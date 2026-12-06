/**
 * `npx tsx scripts/estimate/train.ts`: tune the AI estimate's pattern model on the scans
 * gathered by collect.ts (.cache/estimate/scans/), then test it on held-out repos.
 *
 * Writes:
 *   src/engine/estimate-model.json   weights the browser uses (small, deterministic)
 *   docs/estimate-validation.md      accuracy, calibration table, weights and every repo used
 *
 * Labels (from each scan's proof, which the pattern features never see):
 *   ai-heavy (1)  AI-search repo with >= 30% of sampled commits or merged PRs carrying tier A/B proof
 *   mixed (0)     AI-search repo with some declared AI use, under 30%
 *   human (0)     repo with no commits after 2021-06-30 and no AI proof
 * Split: ~25% of each group held out for testing, chosen by a hash of the OWNER, so one owner's
 * repos never sit on both sides. No dates or repo age are features.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  analyze,
  estimate,
  ESTIMATE_SHARE,
  extractFeatures,
  FEATURE_IDS,
  featureVector,
  patternChance,
  verdictFor,
  VERDICT_LABEL,
  VERDICT_THRESHOLDS,
  type EstimateModel,
  type FeatureId,
  type Features,
  type Report,
  type ScanData,
} from '../../src/engine/index';
import { CANDIDATES_FILE, SCANS_DIR, type Candidate } from './collect';

type Group = 'human' | 'ai-heavy' | 'mixed';

interface Row {
  name: string;
  owner: string;
  group: Group;
  label: 0 | 1;
  declared: number;
  stars: number;
  commits: number;
  features: Features;
  scan: ScanData;
  report: Report;
}

const CUTOFF = '2021-07-01';
const WANT: Record<Group, number> = { human: 40, 'ai-heavy': 40, mixed: 20 };
const TEST_SHARE = 0.25;

/** FNV-1a, for a deterministic owner-based split. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function loadRows(): Row[] {
  const candidates = JSON.parse(readFileSync(CANDIDATES_FILE, 'utf8')) as Candidate[];
  const byName = new Map(candidates.map((c) => [c.nameWithOwner.toLowerCase(), c]));
  const rows: Row[] = [];
  for (const file of readdirSync(SCANS_DIR).filter((f) => f.endsWith('.json'))) {
    const scan = JSON.parse(readFileSync(join(SCANS_DIR, file), 'utf8')) as ScanData;
    const c = byName.get(scan.requested.toLowerCase()) ?? byName.get(scan.repo.nameWithOwner.toLowerCase());
    if (!c) continue;
    const report = analyze(scan);
    const share = (h: Report['headline']['commits']) => (h.sampleSize > 0 ? h.declared / h.sampleSize : 0);
    const declared = Math.max(share(report.headline.commits), share(report.headline.prs));
    const newest = scan.commits.reduce((m, x) => (x.committedDate > m ? x.committedDate : m), '');
    let group: Group | null = null;
    if (c.group === 'human') {
      if (newest !== '' && newest < CUTOFF && declared === 0 && report.repoEvidence.length === 0) group = 'human';
    } else if (declared >= ESTIMATE_SHARE) {
      group = 'ai-heavy';
    } else if (declared > 0) {
      group = 'mixed';
    }
    if (!group) continue;
    const features = extractFeatures(scan);
    if (features.commitCount < 20) continue; // too little history to learn patterns from
    rows.push({
      name: scan.repo.nameWithOwner,
      owner: scan.repo.owner.toLowerCase(),
      group,
      label: group === 'ai-heavy' ? 1 : 0,
      declared,
      stars: c.stars,
      commits: scan.repo.totalCommits ?? scan.commits.length,
      features,
      scan,
      report,
    });
  }
  // Up to WANT per group, most-starred first (deterministic).
  const picked: Row[] = [];
  for (const g of Object.keys(WANT) as Group[]) {
    picked.push(
      ...rows
        .filter((r) => r.group === g)
        .sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name))
        .slice(0, WANT[g]),
    );
  }
  return picked;
}

function split(rows: Row[]): { train: Row[]; test: Row[] } {
  const test = new Set<Row>();
  for (const g of Object.keys(WANT) as Group[]) {
    const inGroup = rows.filter((r) => r.group === g).sort((a, b) => hash(a.owner) - hash(b.owner) || a.name.localeCompare(b.name));
    const owners = [...new Set(inGroup.map((r) => r.owner))];
    const testOwners = new Set(owners.slice(0, Math.ceil(owners.length * TEST_SHARE)));
    for (const r of inGroup) if (testOwners.has(r.owner)) test.add(r);
  }
  return { train: rows.filter((r) => !test.has(r)), test: rows.filter((r) => test.has(r)) };
}

/* ---------- logistic regression ---------- */

function standardise(train: Row[]): EstimateModel {
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) {
    const vals = train.map((r) => r.features.values[id]).filter((v): v is number => v !== null && Number.isFinite(v));
    const mean = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    const sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) : 0;
    features[id] = { mean, std: sd > 1e-9 ? sd : 1, weight: 0 };
  }
  return { version: 1, intercept: 0, features, accuracy: null, testRepos: 0, trainRepos: train.length };
}

function fit(rows: Row[], base: EstimateModel, lambda: number): EstimateModel {
  const X = rows.map((r) => featureVector(r.features, base));
  const y = rows.map((r) => r.label);
  const pos = y.filter((v) => v === 1).length;
  const neg = y.length - pos;
  // Balanced class weights: each class counts as half of the data.
  const cw = y.map((v) => (v === 1 ? y.length / (2 * Math.max(1, pos)) : y.length / (2 * Math.max(1, neg))));
  const w = new Map<FeatureId, number>(FEATURE_IDS.map((id) => [id, 0]));
  let b = 0;
  const lr = 0.3;
  for (let it = 0; it < 6000; it++) {
    const gw = new Map<FeatureId, number>(FEATURE_IDS.map((id) => [id, 0]));
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      const x = X[i];
      if (!x) continue;
      let z = b;
      for (const id of FEATURE_IDS) z += (w.get(id) ?? 0) * x[id];
      const err = (1 / (1 + Math.exp(-z)) - (y[i] ?? 0)) * (cw[i] ?? 1);
      gb += err;
      for (const id of FEATURE_IDS) gw.set(id, (gw.get(id) ?? 0) + err * x[id]);
    }
    b -= (lr * gb) / X.length;
    for (const id of FEATURE_IDS) w.set(id, (w.get(id) ?? 0) - lr * ((gw.get(id) ?? 0) / X.length + lambda * (w.get(id) ?? 0)));
  }
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) features[id] = { ...base.features[id], weight: w.get(id) ?? 0 };
  return { ...base, intercept: b, features };
}

function logLoss(rows: Row[], m: EstimateModel): number {
  let s = 0;
  for (const r of rows) {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, patternChance(r.features, m).chance));
    s -= r.label === 1 ? Math.log(p) : Math.log(1 - p);
  }
  return s / Math.max(1, rows.length);
}

function chooseLambda(train: Row[]): { lambda: number; table: Array<[number, number]> } {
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
      const m = fit(tr, standardise(tr), lambda);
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

function main(): void {
  if (!existsSync(SCANS_DIR)) throw new Error('No scans: run scripts/estimate/collect.ts first.');
  const rows = loadRows();
  const { train, test } = split(rows);
  const { lambda, table } = chooseLambda(train);
  const fitted = fit(train, standardise(train), lambda);

  const scorePatterns = (list: Row[], m: EstimateModel) => list.map((r) => ({ r, p: patternChance(r.features, m).chance }));
  const testScores = scorePatterns(test, fitted);
  const trainScores = scorePatterns(train, fitted);
  const acc = (s: Array<{ r: Row; p: number }>) => s.filter(({ r, p }) => (p >= 0.5 ? 1 : 0) === r.label).length / Math.max(1, s.length);
  const testAcc = acc(testScores);
  const trainAcc = acc(trainScores);
  const brier = testScores.reduce((s, { r, p }) => s + (p - r.label) ** 2, 0) / Math.max(1, testScores.length);

  const model: EstimateModel = {
    version: 1,
    intercept: r4(fitted.intercept),
    features: Object.fromEntries(
      FEATURE_IDS.map((id) => [id, { mean: r4(fitted.features[id].mean), std: r4(fitted.features[id].std), weight: r4(fitted.features[id].weight) }]),
    ) as EstimateModel['features'],
    accuracy: r3(testAcc),
    testRepos: test.length,
    trainRepos: train.length,
  };
  writeFileSync('src/engine/estimate-model.json', `${JSON.stringify(model, null, 2)}\n`);

  // Verdicts on the test set: patterns alone, and the full estimate (patterns + proof).
  const verdictRows = test.map((r) => {
    const patterns = verdictFor(patternChance(r.features, model).chance);
    const full = estimate({ scan: r.scan, report: r.report }, model);
    return { r, patterns, full: full.verdict, fullPercent: full.percent, pPercent: Math.round(patternChance(r.features, model).chance * 100) };
  });
  const fullAcc = test.filter((r) => (estimate({ scan: r.scan, report: r.report }, model).chance >= 0.5 ? 1 : 0) === r.label).length / Math.max(1, test.length);

  const groups: Group[] = ['ai-heavy', 'mixed', 'human'];
  const verdictTable = groups
    .map((g) => {
      const vs = verdictRows.filter((v) => v.r.group === g);
      const count = (k: 'likely-ai' | 'partly-ai' | 'likely-human') => vs.filter((v) => v.patterns === k).length;
      return `| ${g} | ${String(vs.length)} | ${String(count('likely-ai'))} | ${String(count('partly-ai'))} | ${String(count('likely-human'))} |`;
    })
    .join('\n');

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

  const weights = [...FEATURE_IDS]
    .sort((a, b) => Math.abs(model.features[b].weight) - Math.abs(model.features[a].weight))
    .map((id) => `| ${id} | ${model.features[id].weight > 0 ? '+' : ''}${model.features[id].weight.toFixed(3)} | ${model.features[id].mean.toFixed(3)} | ${model.features[id].std.toFixed(3)} |`)
    .join('\n');

  const repoLine = (r: Row, side: string) => {
    const v = verdictRows.find((x) => x.r === r);
    const extra = v ? ` | ${String(v.pPercent)}% → ${VERDICT_LABEL[v.patterns]}` : ' | –';
    return `| ${r.name} | ${side} | ${r.group} | ${(r.declared * 100).toFixed(0)}% | ${String(r.features.commitCount)}${extra} |`;
  };
  const counts = (list: Row[]) => groups.map((g) => `${String(list.filter((r) => r.group === g).length)} ${g}`).join(', ');

  const doc = `# AI estimate: how it was tuned and how well it does

Generated by \`npx tsx scripts/estimate/train.ts\` from real GitHub repos fetched with
\`scripts/estimate/collect.ts\`. Re-run both to re-tune. The weights the site uses are in
\`src/engine/estimate-model.json\`; the code is \`src/engine/estimate.ts\`.

## Result

- **Held-out accuracy (patterns alone, AI signatures and declarations hidden): ${pct(testAcc)}**
  on ${String(test.length)} test repos (${counts(test)}). "Right" = the chance is 50% or more exactly when the repo is AI-heavy.
- Training accuracy: ${pct(trainAcc)} on ${String(train.length)} repos (${counts(train)}).
- Brier score on the test repos (0 is perfect, 0.25 is a coin flip): ${brier.toFixed(3)}.
- With the proof layer added (what the site shows), test accuracy is ${pct(fullAcc)}. This number is
  flattering by construction: the AI-heavy label itself comes from proof, and proof of 30% or more
  sets the verdict directly. The patterns-only number above is the honest one, and the one the site quotes.

## What each test group was called (patterns alone)

Verdict thresholds: Likely AI-built at ${pct(VERDICT_THRESHOLDS.likelyAi)} or more, Partly AI-built from ${pct(VERDICT_THRESHOLDS.partlyAi)}, else Likely human-built.

| Group | Repos | Likely AI-built | Partly AI-built | Likely human-built |
|---|---|---|---|---|
${verdictTable}

## Calibration (test repos, patterns alone)

| Predicted chance | Repos | Mean predicted | Actually AI-heavy |
|---|---|---|---|
${calib}

## How it was built

- **Groups.** human = well-known repos with no commits after 2021-06-30 and no AI proof.
  ai-heavy = recent repos found by searching commits for AI tool signatures, kept when 30% or more of
  sampled commits or merged PRs carry tier A/B proof. mixed = recent repos from the same searches
  with some declared AI use under 30% (labelled not AI-heavy). Repos with fewer than 20 measurable
  commits were left out. At most one repo per owner.
- **Hidden from the patterns.** Every line with an AI signature, declaration, session link or trailer
  is removed from commit messages and PR descriptions before measuring; bot-authored commits and PRs
  are skipped. No dates, repo age, stars or contributor counts are features.
- **Model.** Logistic regression on ${String(FEATURE_IDS.length)} standardised signals, balanced class weights, L2 penalty
  chosen by 5-fold cross-validation on the training repos (split by owner). Signals are pulled
  towards average for repos with few commits or PRs (shrink ${'`'}n/(n+20)${'`'} for commits, ${'`'}n/(n+10)${'`'} for PRs).
- **Split.** ${pct(TEST_SHARE)} of each group held out by a hash of the owner name, never seen in training or tuning.
- **Proof layer (rules, not learned).** Declared AI use of 30% or more gives "Likely AI-built" at 99%.
  Smaller declared shares, AI config files, unverified agents and agent-named PR branches add fixed
  amounts (see EVIDENCE_WEIGHTS in src/engine/estimate.ts).

Penalty search (mean validation log loss, lower is better; chosen: ${String(lambda)}):

| L2 penalty | Log loss |
|---|---|
${table.map(([l, v]) => `| ${String(l)} | ${v.toFixed(3)} |`).join('\n')}

## Known weak spots

- The human repos are all from before mid-2021 and are mostly large, popular, many-author projects,
  while the AI-heavy repos are recent and mostly small. Some of what the model learned may be
  "new, small, one-person project" rather than "AI". The mixed group (recent, labelled not AI-heavy)
  pushes against this, but it is small.
- Labels come from declared proof. A "mixed" or "human" repo with heavy undeclared AI use is labelled wrong.
- ${String(test.length)} test repos is a small sample: one repo moves the accuracy by about ${(100 / Math.max(1, test.length)).toFixed(0)} points.

## Weights (strongest first; positive pushes towards AI-heavy)

| Signal | Weight | Mean | Std |
|---|---|---|---|
${weights}

Intercept: ${model.intercept.toFixed(3)}

## Repos used

| Repo | Set | Group | Declared | Commits measured | Test: chance → verdict (patterns) |
|---|---|---|---|---|---|
${[...test.map((r) => repoLine(r, 'test')), ...train.map((r) => repoLine(r, 'train'))].join('\n')}
`;
  writeFileSync('docs/estimate-validation.md', doc);
  console.log(`groups: ${counts(rows)}`);
  console.log(`lambda ${String(lambda)}; train ${pct(trainAcc)}; TEST ${pct(testAcc)} (n=${String(test.length)}); with proof ${pct(fullAcc)}; brier ${brier.toFixed(3)}`);
}

main();
