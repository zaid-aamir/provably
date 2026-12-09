/**
 * `npx tsx scripts/estimate/train.ts`: tune the AI estimate's pattern model on the scans
 * gathered by collect.ts (.cache/estimate/scans/), then test it on held-out repos and on the
 * 50-repo check in ../research/state-of-ai-2026-12 (test only, never trained on).
 *
 * Writes:
 *   src/engine/estimate-model.json   weights the browser uses (small, deterministic)
 *   docs/estimate-validation.md      accuracy per group, signal check, calibration, the 50-repo
 *                                    before/after table and every repo used
 *
 * Groups (from each scan's proof, which the pattern features never see; "declared" = the larger
 * of the declared shares of sampled commits and merged PRs, tier A/B only):
 *   old-human   (0)  well-known repo with no commits after 2021-06-30 and no AI proof
 *   modern-low  (0)  recent repo (sampled commits from 2025 on) found WITHOUT searching for AI,
 *                    declared under 5%
 *   mixed       (0)  declared from 5% (or any, for repos found by AI-signature search) to under 30%
 *   ai-heavy    (1)  declared 30% or more
 * Split: ~25% of each group held out for testing, chosen by a hash of the OWNER, so one owner's
 * repos never sit on both sides. The 50-repo check is added to the test side. No dates or repo
 * age are features.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentBranchShare,
  analyze,
  estimate,
  ESTIMATE_SHARE,
  extractFeatures,
  FEATURE_IDS,
  featureVector,
  LOW_PROOF,
  patternChance,
  VERDICT_LABEL,
  VERDICT_THRESHOLDS,
  type EstimateModel,
  type FeatureId,
  type Features,
  type Report,
  type ScanData,
  type Verdict,
} from '../../src/engine/index';
import { CANDIDATES_FILE, MODERN_FILE, RESEARCH_DIR, SCANS_DIR, type Candidate } from './collect';

type Group = 'old-human' | 'modern-low' | 'mixed' | 'ai-heavy';
type Source = Candidate['group'] | 'check';

const GROUPS: readonly Group[] = ['old-human', 'modern-low', 'mixed', 'ai-heavy'];
const NEGATIVE: readonly Group[] = ['old-human', 'modern-low', 'mixed'];

interface Row {
  name: string;
  owner: string;
  source: Source;
  group: Group;
  label: 0 | 1;
  declared: number;
  stars: number;
  authors: number;
  features: Features;
  scan: ScanData;
  report: Report;
}

const OLD_CUTOFF = '2021-07-01';
const MODERN_FROM = '2025-01-01';
const LOW_SHARE = LOW_PROOF.share;
/** At most this many training-pool repos per group, most-starred first. */
const WANT: Record<Group, number> = { 'old-human': 40, 'modern-low': 90, mixed: 40, 'ai-heavy': 60 };
const TEST_SHARE = 0.25;
/** Modern low-AI accuracy (site estimate, chance under 50%) needed to switch the low-proof cap off. */
const CAP_OFF_ACCURACY = 0.85;
/** Signal check: a signal is switched off when it tracks team size this strongly... */
const TEAM_CORR_MAX = 0.4;
/** ...or when fewer repos than this in the modern low-AI or AI-heavy training group have a value. */
const MIN_TO_CHECK = 8;

/** FNV-1a, for a deterministic owner-based split. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const declaredShare = (report: Report) => {
  const share = (h: Report['headline']['commits']) => (h.sampleSize > 0 ? h.declared / h.sampleSize : 0);
  return Math.max(share(report.headline.commits), share(report.headline.prs));
};

function groupFor(source: Source, declared: number, newest: string, configFiles: number): Group | null {
  if (source === 'human') return newest !== '' && newest < OLD_CUTOFF && declared === 0 && configFiles === 0 ? 'old-human' : null;
  if (source === 'ai') return declared >= ESTIMATE_SHARE ? 'ai-heavy' : declared > 0 ? 'mixed' : null;
  // modern search and the 50-repo check
  if (newest < MODERN_FROM) return null;
  return declared >= ESTIMATE_SHARE ? 'ai-heavy' : declared >= LOW_SHARE ? 'mixed' : 'modern-low';
}

function authorCount(scan: ScanData): number {
  const keys = new Set<string>();
  for (const c of scan.commits) {
    if (!c || c.parents.totalCount >= 2) continue;
    const a = c.author;
    const name = a?.name ?? '';
    if (/\[bot\]$|^(dependabot|renovate|github-actions)\b/i.test(name)) continue;
    keys.add((a?.user?.login ?? a?.email ?? name).toLowerCase());
  }
  return keys.size;
}

function toRow(scan: ScanData, source: Source, stars: number): Row | null {
  const report = analyze(scan);
  const declared = declaredShare(report);
  const newest = scan.commits.reduce((m, x) => (x && x.committedDate > m ? x.committedDate : m), '');
  const group = groupFor(source, declared, newest, report.repoEvidence.length);
  if (!group) return null;
  const features = extractFeatures(scan);
  if (features.commitCount < 20) return null; // too little history to learn patterns from
  return {
    name: scan.repo.nameWithOwner,
    owner: scan.repo.owner.toLowerCase(),
    source,
    group,
    label: group === 'ai-heavy' ? 1 : 0,
    declared,
    stars,
    authors: authorCount(scan),
    features,
    scan,
    report,
  };
}

function loadPool(): Row[] {
  const candidates = [
    ...(JSON.parse(readFileSync(CANDIDATES_FILE, 'utf8')) as Candidate[]),
    ...(existsSync(MODERN_FILE) ? (JSON.parse(readFileSync(MODERN_FILE, 'utf8')) as Candidate[]) : []),
  ];
  const byName = new Map(candidates.map((c) => [c.nameWithOwner.toLowerCase(), c]));
  const rows: Row[] = [];
  for (const file of readdirSync(SCANS_DIR).filter((f) => f.endsWith('.json'))) {
    const scan = JSON.parse(readFileSync(join(SCANS_DIR, file), 'utf8')) as ScanData;
    const c = byName.get(scan.requested.toLowerCase()) ?? byName.get(scan.repo.nameWithOwner.toLowerCase());
    if (!c) continue;
    const row = toRow(scan, c.group, c.stars);
    if (row) rows.push(row);
  }
  const picked: Row[] = [];
  for (const g of GROUPS) {
    picked.push(
      ...rows
        .filter((r) => r.group === g)
        .sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name))
        .slice(0, WANT[g]),
    );
  }
  return picked;
}

/** The 50-repo check: big, well-known repos scanned through the live site. Test only. */
function loadCheck(): Array<{ repo: string; row: Row | null }> {
  const list = readFileSync(join(RESEARCH_DIR, 'repos.txt'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[1] ?? '')
    .filter((r) => r.includes('/'));
  return list.map((repo) => {
    const file = join(RESEARCH_DIR, 'scans', `${repo.replace('/', '__')}.json`);
    if (!existsSync(file)) return { repo, row: null };
    return { repo, row: toRow(JSON.parse(readFileSync(file, 'utf8')) as ScanData, 'check', 0) };
  });
}

function split(rows: Row[]): { train: Row[]; test: Row[] } {
  const test = new Set<Row>();
  for (const g of GROUPS) {
    const inGroup = rows.filter((r) => r.group === g).sort((a, b) => hash(a.owner) - hash(b.owner) || a.name.localeCompare(b.name));
    const owners = [...new Set(inGroup.map((r) => r.owner))];
    const testOwners = new Set(owners.slice(0, Math.ceil(owners.length * TEST_SHARE)));
    for (const r of inGroup) if (testOwners.has(r.owner)) test.add(r);
  }
  return { train: rows.filter((r) => !test.has(r)), test: rows.filter((r) => test.has(r)) };
}

/* ---------- signal check: does a signal measure AI use, or project era and team size? ---------- */

interface SignalCheck {
  id: FeatureId;
  aiSeparation: number;
  eraShift: number;
  teamCorr: number;
  keep: boolean;
  why: string;
}

const meanOf = (xs: number[]) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sdOf = (xs: number[]) => {
  const m = meanOf(xs);
  return xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)) : 0;
};

/** Cohen's d of a against b (positive: a is higher). */
function effectSize(a: number[], b: number[]): number {
  if (a.length < 2 || b.length < 2) return 0;
  const pooled = Math.sqrt(((a.length - 1) * sdOf(a) ** 2 + (b.length - 1) * sdOf(b) ** 2) / (a.length + b.length - 2));
  return pooled > 1e-9 ? (meanOf(a) - meanOf(b)) / pooled : 0;
}

function correlation(xs: number[], ys: number[]): number {
  if (xs.length < 3) return 0;
  const mx = meanOf(xs);
  const my = meanOf(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

function checkSignals(train: Row[]): SignalCheck[] {
  const vals = (g: Group, id: FeatureId) =>
    train.filter((r) => r.group === g).map((r) => r.features.values[id]).filter((v): v is number => v !== null && Number.isFinite(v));
  return FEATURE_IDS.map((id) => {
    const aiSeparation = effectSize(vals('ai-heavy', id), vals('modern-low', id));
    const eraShift = effectSize(vals('modern-low', id), vals('old-human', id));
    // Team size, inside the repos that are NOT AI-heavy: a signal that follows the number of
    // authors there is measuring the team, not AI.
    const pairs = train
      .filter((r) => r.label === 0 && r.features.values[id] !== null)
      .map((r) => [r.features.values[id] ?? 0, Math.log2(1 + r.authors)] as const);
    const teamCorr = correlation(
      pairs.map((p) => p[0]),
      pairs.map((p) => p[1]),
    );
    let keep = true;
    let why = 'kept';
    if (vals('modern-low', id).length < MIN_TO_CHECK || vals('ai-heavy', id).length < MIN_TO_CHECK) {
      // Size signals are measured only on small repos (GitHub's stats are too costly on big ones).
      keep = false;
      why = 'off: too few modern repos measured to check';
    } else if (Math.abs(teamCorr) >= TEAM_CORR_MAX) {
      keep = false;
      why = 'off: follows team size';
    } else if (Math.sign(eraShift) === Math.sign(aiSeparation) && Math.abs(eraShift) >= Math.abs(aiSeparation)) {
      keep = false;
      why = 'off: mostly project era';
    }
    return { id, aiSeparation, eraShift, teamCorr, keep, why };
  });
}

/* ---------- logistic regression ---------- */

function standardise(train: Row[], version: number): EstimateModel {
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) {
    const vals = train.map((r) => r.features.values[id]).filter((v): v is number => v !== null && Number.isFinite(v));
    const mean = meanOf(vals);
    const sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) : 0;
    features[id] = { mean, std: sd > 1e-9 ? sd : 1, weight: 0 };
  }
  return { version, intercept: 0, features, accuracy: null, testRepos: 0, trainRepos: train.length, lowProofCap: true };
}

/**
 * Row weights: AI-heavy repos count as half the data, and the half that is NOT AI-heavy is shared
 * equally by its groups, so the modern low-AI group weighs as much as the old human one.
 */
function rowWeights(rows: Row[]): number[] {
  const present = NEGATIVE.filter((g) => rows.some((r) => r.group === g));
  const count = (g: Group) => rows.filter((r) => r.group === g).length;
  return rows.map((r) =>
    r.label === 1 ? rows.length / (2 * Math.max(1, count('ai-heavy'))) : rows.length / (2 * present.length * Math.max(1, count(r.group))),
  );
}

function fit(rows: Row[], base: EstimateModel, lambda: number, active: readonly FeatureId[]): EstimateModel {
  const X = rows.map((r) => featureVector(r.features, base));
  const y = rows.map((r) => r.label);
  const cw = rowWeights(rows);
  const w = new Map<FeatureId, number>(FEATURE_IDS.map((id) => [id, 0]));
  let b = 0;
  const lr = 0.3;
  for (let it = 0; it < 6000; it++) {
    const gw = new Map<FeatureId, number>(active.map((id) => [id, 0]));
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      const x = X[i];
      if (!x) continue;
      let z = b;
      for (const id of active) z += (w.get(id) ?? 0) * x[id];
      const err = (1 / (1 + Math.exp(-z)) - (y[i] ?? 0)) * (cw[i] ?? 1);
      gb += err;
      for (const id of active) gw.set(id, (gw.get(id) ?? 0) + err * x[id]);
    }
    b -= (lr * gb) / X.length;
    for (const id of active) w.set(id, (w.get(id) ?? 0) - lr * ((gw.get(id) ?? 0) / X.length + lambda * (w.get(id) ?? 0)));
  }
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) features[id] = { ...base.features[id], weight: w.get(id) ?? 0 };
  return { ...base, intercept: b, features };
}

function logLoss(rows: Row[], m: EstimateModel): number {
  const cw = rowWeights(rows);
  let s = 0;
  let total = 0;
  rows.forEach((r, i) => {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, patternChance(r.features, m).chance));
    s -= (cw[i] ?? 1) * (r.label === 1 ? Math.log(p) : Math.log(1 - p));
    total += cw[i] ?? 1;
  });
  return s / Math.max(1e-9, total);
}

function chooseLambda(train: Row[], active: readonly FeatureId[]): { lambda: number; table: Array<[number, number]> } {
  const lambdas = [0.003, 0.01, 0.03, 0.1, 0.3, 1];
  const folds = 5;
  const owners = [...new Set(train.map((r) => r.owner))].sort((a, b) => hash(a) - hash(b) || a.localeCompare(b));
  const foldOf = new Map(owners.map((o, i) => [o, i % folds]));
  const table: Array<[number, number]> = [];
  for (const lambda of lambdas) {
    let total = 0;
    for (let k = 0; k < folds; k++) {
      const tr = train.filter((r) => foldOf.get(r.owner) !== k);
      const va = train.filter((r) => foldOf.get(r.owner) === k);
      const m = fit(tr, standardise(tr, 0), lambda, active);
      total += logLoss(va, m) * va.length;
    }
    table.push([lambda, total / train.length]);
  }
  const best = [...table].sort((a, b) => a[1] - b[1])[0];
  return { lambda: best ? best[0] : 0.1, table };
}

/* ---------- report ---------- */

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const sgn = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`;

interface BeforeRow {
  repo: string;
  verdict?: Verdict;
  percent?: number;
}

function main(): void {
  if (!existsSync(SCANS_DIR)) throw new Error('No scans: run scripts/estimate/collect.ts first.');
  const check = loadCheck();
  const checkRows = check.map((c) => c.row).filter((r): r is Row => r !== null);
  // The check's owners never train (an older candidate list could hold one of their repos).
  const checkOwners = new Set(check.map((c) => (c.repo.split('/')[0] ?? '').toLowerCase()));
  const pool = loadPool().filter((r) => !checkOwners.has(r.owner));
  const poolSplit = split(pool);
  const train = poolSplit.train;
  const test = [...poolSplit.test, ...checkRows];

  const signals = checkSignals(train);
  const active = signals.filter((s) => s.keep).map((s) => s.id);
  const { lambda, table } = chooseLambda(train, active);
  const fitted = fit(train, standardise(train, 2), lambda, active);

  const model: EstimateModel = {
    version: 2,
    intercept: r4(fitted.intercept),
    features: Object.fromEntries(
      FEATURE_IDS.map((id) => [id, { mean: r4(fitted.features[id].mean), std: r4(fitted.features[id].std), weight: r4(fitted.features[id].weight) }]),
    ) as EstimateModel['features'],
    accuracy: null,
    testRepos: test.length,
    trainRepos: train.length,
    lowProofCap: true,
  };

  // Scores on the test side: patterns alone, and the site estimate (patterns + proof) with and
  // without the low-proof cap.
  const uncapped: EstimateModel = { ...model, lowProofCap: false };
  const scored = (list: Row[]) =>
    list.map((r) => ({
      r,
      p: patternChance(r.features, model).chance,
      site: estimate({ scan: r.scan, report: r.report }, uncapped),
      capped: estimate({ scan: r.scan, report: r.report }, model),
    }));
  const testScores = scored(test);
  const trainScores = scored(train);
  const right = (label: 0 | 1, chance: number) => (chance >= 0.5 ? 1 : 0) === label;
  const accP = (s: ReturnType<typeof scored>) => s.filter((x) => right(x.r.label, x.p)).length / Math.max(1, s.length);
  const testAcc = accP(testScores);
  const trainAcc = accP(trainScores);
  const brier = testScores.reduce((s, x) => s + (x.p - x.r.label) ** 2, 0) / Math.max(1, testScores.length);

  const inGroup = (g: Group) => testScores.filter((x) => x.r.group === g);
  const modernLow = inGroup('modern-low');
  const modernLowSiteAcc = modernLow.filter((x) => right(0, x.site.chance)).length / Math.max(1, modernLow.length);
  const capOn = modernLow.length < 15 || modernLowSiteAcc < CAP_OFF_ACCURACY;
  const modernLowLikelyAiUncapped = modernLow.filter((x) => x.site.verdict === 'likely-ai').length;
  model.lowProofCap = capOn;
  model.accuracy = r3(testAcc);
  writeFileSync('src/engine/estimate-model.json', `${JSON.stringify(model, null, 2)}\n`);
  const shown = (x: ReturnType<typeof scored>[number]) => (capOn ? x.capped : x.site);

  const groupTable = GROUPS.map((g) => {
    const xs = inGroup(g);
    const fromCheck = xs.filter((x) => x.r.source === 'check').length;
    const n = xs.length;
    const rp = xs.filter((x) => right(x.r.label, x.p)).length;
    const rs = xs.filter((x) => right(x.r.label, shown(x).chance)).length;
    const v = (k: Verdict) => String(xs.filter((x) => shown(x).verdict === k).length);
    return `| ${g} | ${String(n)}${fromCheck > 0 ? ` (${String(fromCheck)} from the 50-repo check)` : ''} | ${n > 0 ? pct(rp / n) : '–'} | ${n > 0 ? pct(rs / n) : '–'} | ${v('likely-ai')} | ${v('partly-ai')} | ${v('likely-human')} |`;
  }).join('\n');
  const groupLine = GROUPS.map((g) => {
    const xs = inGroup(g);
    return `${g} ${xs.length > 0 ? pct(xs.filter((x) => right(x.r.label, x.p)).length / xs.length) : '–'} (n=${String(xs.length)})`;
  }).join(', ');

  const bins = [0, 0.2, 0.4, 0.6, 0.8, 1.0001];
  const calib = bins
    .slice(0, -1)
    .map((lo, i) => {
      const hi = bins[i + 1] ?? 1;
      const inBin = testScores.filter(({ p }) => p >= lo && p < hi);
      const observed = inBin.length > 0 ? inBin.filter(({ r }) => r.label === 1).length / inBin.length : null;
      const meanP = inBin.length > 0 ? inBin.reduce((s, { p }) => s + p, 0) / inBin.length : null;
      return `| ${String(Math.round(lo * 100))}–${String(Math.min(100, Math.round(hi * 100)))}% | ${String(inBin.length)} | ${meanP === null ? '–' : pct(meanP)} | ${observed === null ? '–' : pct(observed)} |`;
    })
    .join('\n');

  const signalTable = signals
    .map((s) => `| ${s.id} | ${sgn(s.aiSeparation)} | ${sgn(s.eraShift)} | ${sgn(s.teamCorr)} | ${s.why} |`)
    .join('\n');

  const weights = [...FEATURE_IDS]
    .sort((a, b) => Math.abs(model.features[b].weight) - Math.abs(model.features[a].weight))
    .map((id) => `| ${id} | ${model.features[id].weight > 0 ? '+' : ''}${model.features[id].weight.toFixed(3)} | ${model.features[id].mean.toFixed(3)} | ${model.features[id].std.toFixed(3)} |`)
    .join('\n');

  // The 50-repo check, before (the published model, saved in results.json) and after.
  const beforeFile = join(RESEARCH_DIR, 'results.json');
  const before = existsSync(beforeFile) ? (JSON.parse(readFileSync(beforeFile, 'utf8')) as BeforeRow[]) : [];
  const beforeOf = new Map(before.map((b) => [b.repo.toLowerCase(), b]));
  const afterRows = check.map(({ repo, row }) => {
    const scanFile = join(RESEARCH_DIR, 'scans', `${repo.replace('/', '__')}.json`);
    const scan = existsSync(scanFile) ? (JSON.parse(readFileSync(scanFile, 'utf8')) as ScanData) : null;
    const report = scan ? analyze(scan) : null;
    const after = scan && report ? estimate({ scan, report }, model) : null;
    const b = beforeOf.get(repo.toLowerCase());
    const declared = report ? declaredShare(report) : null;
    const branches = scan ? agentBranchShare(scan).share : null;
    return { repo, row, b, after, declared, branches };
  });
  const label = (v: Verdict | undefined, p: number | undefined) => (v && p !== undefined ? `${VERDICT_LABEL[v]} (${String(p)}%)` : '–');
  const checkTable = afterRows
    .map(
      (x) =>
        `| ${x.repo} | ${x.declared === null ? '–' : pct(x.declared)} | ${x.branches === null ? '–' : pct(x.branches)} | ${x.row ? x.row.group : 'not used'} | ${label(x.b?.verdict, x.b?.percent)} | ${label(x.after?.verdict, x.after?.percent)} | ${(x.after?.reasons.slice(0, 2).map((r) => `${r.direction === 'up' ? '↑' : '↓'} ${r.text}`) ?? []).join('; ')} |`,
    )
    .join('\n');
  const tally = (pick: (x: (typeof afterRows)[number]) => Verdict | undefined) =>
    (['likely-ai', 'partly-ai', 'likely-human'] as const).map((k) => `${String(afterRows.filter((x) => pick(x) === k).length)} ${VERDICT_LABEL[k]}`).join(', ');
  const zeroProof = afterRows.filter((x) => x.declared !== null && x.declared < LOW_SHARE);

  const repoLine = (x: ReturnType<typeof scored>[number] | null, r: Row, side: string) => {
    const extra = x ? ` | ${String(Math.round(x.p * 100))}% | ${VERDICT_LABEL[shown(x).verdict]} (${String(shown(x).percent)}%)` : ' | – | –';
    return `| ${r.name} | ${side} | ${r.group} | ${(r.declared * 100).toFixed(0)}% | ${String(r.features.commitCount)} | ${String(r.authors)}${extra} |`;
  };
  const counts = (list: Row[]) => GROUPS.map((g) => `${String(list.filter((r) => r.group === g).length)} ${g}`).join(', ');

  const doc = `# AI estimate: how it was tuned and how well it does

Generated by \`npx tsx scripts/estimate/train.ts\` from real GitHub repos fetched with
\`scripts/estimate/collect.ts\`, plus the 50-repo check in \`../research/state-of-ai-2026-12\`
(test only). Re-run both to re-tune. The weights the site uses are in
\`src/engine/estimate-model.json\`; the code is \`src/engine/estimate.ts\`.

## Result

- **Held-out accuracy, patterns alone (AI signatures and declarations hidden): ${pct(testAcc)}** on
  ${String(test.length)} test repos (${counts(test)}). By group: ${groupLine}.
  "Right" = the chance is 50% or more exactly when the repo is AI-heavy.
- Training accuracy: ${pct(trainAcc)} on ${String(train.length)} repos (${counts(train)}).
- Brier score on the test repos (0 is perfect, 0.25 is a coin flip): ${brier.toFixed(3)}.
- Modern low-AI repos, site estimate (patterns + proof, before any cap): ${pct(modernLowSiteAcc)} right
  (n=${String(modernLow.length)}); ${String(modernLowLikelyAiUncapped)} of them would be called "Likely AI-built" without the cap. The low-proof cap is **${capOn ? 'ON' : 'off'}** (it switches off at ${pct(CAP_OFF_ACCURACY)} with 15 or more
  such test repos): ${capOn ? `with under ${pct(LOW_SHARE)} declared AI and under ${pct(LOW_PROOF.branchShare)} of PRs from agent branches, the verdict stops at "Partly AI-built" (${pct(LOW_PROOF.chance)}).` : 'pattern-only verdicts are shown as they are.'}

## Per group (test repos; the site columns are what a report shows)

Verdict thresholds: Likely AI-built at ${pct(VERDICT_THRESHOLDS.likelyAi)} or more, Partly AI-built from ${pct(VERDICT_THRESHOLDS.partlyAi)}, else Likely human-built.

| Group | Test repos | Right, patterns alone | Right, site | Site: Likely AI-built | Partly AI-built | Likely human-built |
|---|---|---|---|---|---|---|
${groupTable}

"Right" for mixed repos means "not called AI-heavy" (chance under 50%), which is strict: they do
have some declared AI use, and the proof layer pushes them up on purpose.

## The 50-repo check, before and after

Big, well-known repos scanned through the live site on 7 December 2026. Never used for training.
"Before" is the first published model (results.json); "after" is this one, as a report shows it.
Declared = larger of the declared shares of sampled commits and merged PRs. Branches = share of
merged PRs from agent-named branches (claude/…, codex/…).

- Before: ${tally((x) => x.b?.verdict)}.
- After: ${tally((x) => x.after?.verdict)}.
- Repos with under ${pct(LOW_SHARE)} declared AI (${String(zeroProof.length)}): before ${String(zeroProof.filter((x) => x.b?.verdict === 'likely-ai').length)} called Likely AI-built, after ${String(zeroProof.filter((x) => x.after?.verdict === 'likely-ai').length)}.

| Repo | Declared | Branches | Group | Before | After | Top reasons after |
|---|---|---|---|---|---|---|
${checkTable}

## Signal check (training repos)

Each signal's separation between AI-heavy and modern low-AI repos, its shift from old to modern
low-AI repos (project era), and its correlation with the number of authors inside the repos that
are not AI-heavy (team size). Effect sizes are Cohen's d. A signal is switched off (weight 0) when
it follows team size (|r| ≥ ${TEAM_CORR_MAX.toFixed(1)}) or when its era shift points the same way as its AI
separation and is at least as large.

| Signal | AI vs modern low-AI | Era (modern vs old) | Team size (r) | Decision |
|---|---|---|---|---|
${signalTable}

## Calibration (test repos, patterns alone)

| Predicted chance | Repos | Mean predicted | Actually AI-heavy |
|---|---|---|---|
${calib}

## How it was built

- **Groups.** old-human = well-known repos with no commits after 2021-06-30 and no AI proof.
  modern-low = recent, active repos found by plain repository search (not by AI signatures), of every
  size from 10 to 100,000+ stars, with sampled commits from 2025 on and under ${pct(LOW_SHARE)} declared AI.
  ai-heavy = 30% or more of sampled commits or merged PRs carry tier A/B proof. mixed = the rest
  in between (labelled not AI-heavy). Repos with fewer than 20 measurable commits were left out.
  At most one repo per owner.
- **Hidden from the patterns.** Every line with an AI signature, declaration, session link or trailer
  is removed from commit messages and PR descriptions before measuring; bot-authored commits and PRs
  are skipped. No dates, repo age, stars or contributor counts are features. Timing signals are
  measured per author.
- **Model.** Logistic regression on the ${String(active.length)} signals the check above kept (of ${String(FEATURE_IDS.length)}),
  standardised. AI-heavy repos weigh half; the other half is shared equally by old-human,
  modern-low and mixed. L2 penalty chosen by 5-fold cross-validation on the training repos
  (split by owner). Signals are pulled towards average for repos with few commits or PRs
  (shrink ${'`'}n/(n+20)${'`'} for commits, ${'`'}n/(n+10)${'`'} for PRs).
- **Split.** ${pct(TEST_SHARE)} of each group held out by a hash of the owner name, never seen in training or
  tuning, plus the 50-repo check.
- **Proof layer (rules, not learned).** Declared AI use of 30% or more gives "Likely AI-built" at 99%.
  Smaller declared shares, AI config files (small: most big projects have one now), tier C agents
  and the share of PRs from agent-named branches add fixed amounts (EVIDENCE_WEIGHTS in
  src/engine/estimate.ts).

Penalty search (weighted validation log loss, lower is better; chosen: ${String(lambda)}):

| L2 penalty | Log loss |
|---|---|
${table.map(([l, v]) => `| ${String(l)} | ${v.toFixed(3)} |`).join('\n')}

## Known weak spots

- Labels come from declared proof. A "modern low-AI" repo with heavy undeclared AI use is labelled
  human-ish, and AI-tool makers often do not sign their own work (openai/codex and sst/opencode
  show 0% declared). Some "errors" on that group may be the model being right.
- The AI-heavy repos are mostly small, recent projects found by searching for signatures; the big
  AI-heavy projects in the 50-repo check are the main test of whether that carries over.
- ${String(test.length)} test repos; one repo moves a group's accuracy by several points.

## Weights (strongest first; positive pushes towards AI-heavy)

| Signal | Weight | Mean | Std |
|---|---|---|---|
${weights}

Intercept: ${model.intercept.toFixed(3)}

## Repos used

| Repo | Set | Group | Declared | Commits measured | Authors | Test: patterns chance | Test: site verdict |
|---|---|---|---|---|---|---|---|
${[...test.map((r) => repoLine(testScores.find((x) => x.r === r) ?? null, r, r.source === 'check' ? 'test (check)' : 'test')), ...train.map((r) => repoLine(null, r, 'train'))].join('\n')}
`;
  writeFileSync('docs/estimate-validation.md', doc);
  console.log(`pool: ${counts(pool)}; check rows: ${counts(checkRows)}`);
  console.log(`signals off: ${signals.filter((s) => !s.keep).map((s) => `${s.id} (${s.why})`).join(', ') || 'none'}`);
  console.log(`lambda ${String(lambda)}; train ${pct(trainAcc)}; TEST ${pct(testAcc)} (n=${String(test.length)}); ${groupLine}`);
  console.log(`modern-low site accuracy ${pct(modernLowSiteAcc)}; likely-ai without cap ${String(modernLowLikelyAiUncapped)}/${String(modernLow.length)}; cap ${capOn ? 'ON' : 'off'}`);
  console.log(`50-repo check after: ${tally((x) => x.after?.verdict)}`);
  for (const r of ['kubernetes/kubernetes', 'nodejs/node', 'angular/angular', 'django/django', 'facebook/react', 'microsoft/vscode', 'oven-sh/bun', 'fastapi/fastapi', 'astral-sh/uv']) {
    const x = afterRows.find((a) => a.repo === r);
    console.log(`  ${r}: ${label(x?.b?.verdict, x?.b?.percent)} -> ${label(x?.after?.verdict, x?.after?.percent)}`);
  }
}

main();
