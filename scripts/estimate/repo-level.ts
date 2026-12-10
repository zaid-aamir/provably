/**
 * `npx tsx scripts/estimate/repo-level.ts`: round 2, step 1. Where is the text model's signal lost
 * between single items and the repo verdict, and which repo-level model keeps it?
 *
 * Reads the per-repo item scores that `DUMP=1 npx tsx scripts/estimate/train.ts` writes to
 * .cache/estimate/itemscores/ (out of fold for training repos, final text model for test repos).
 * Every CHOICE (signals, weighting, mixed-repo handling, penalty) is made on training repos
 * out of fold (5 folds by owner). Test repos are scored once, at the end, for the report.
 * Item labels (proof on an item) are read only for the diagnosis, never as a repo signal.
 *
 * Writes .cache/estimate/repo-level.json (choices and numbers) and prints a report.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIST_IDS, scoreDistribution } from '../../src/engine/score-dist';
import { FEATURE_IDS, MODEL, patternChance, type EstimateModel, type Features } from '../../src/engine/index';

const DIR = process.env.ITEMSCORES_DIR ?? '.cache/estimate/itemscores';
type Group = 'old-human' | 'modern-low' | 'mixed' | 'ai-heavy';
const GROUPS: readonly Group[] = ['old-human', 'modern-low', 'mixed', 'ai-heavy'];

interface Dumped {
  name: string;
  owner: string;
  group: Group;
  label: 0 | 1;
  declared: number;
  authors: number;
  split: 'train' | 'test';
  fold: number;
  features: Features;
  commits: Array<[number, string, string, number | null, number, 0 | 1]>;
  prs: Array<[number, string, 0 | 1, string]>;
}

export interface RepoRow {
  name: string;
  owner: string;
  group: Group;
  label: 0 | 1;
  declared: number;
  split: 'train' | 'test';
  fold: number;
  n: number;
  m: number;
  values: Record<string, number | null>;
  features: Features;
  /** For the diagnosis only. */
  items: { commitPos: number[]; commitUnsigned: number[]; prPos: number[]; prUnsigned: number[] };
}

export function loadRepoRows(dir: string = DIR): RepoRow[] {
  const rows: RepoRow[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
    const d = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Dumped;
    const dist = scoreDistribution(
      d.commits.map((c) => ({ score: c[0], date: c[1], author: c[2] })),
      d.prs.map((p) => ({ score: p[0], date: p[1] })),
    );
    rows.push({
      name: d.name,
      owner: d.owner,
      group: d.group,
      label: d.label,
      declared: d.declared,
      split: d.split,
      fold: d.fold,
      n: d.features.commitCount,
      m: d.features.prCount,
      values: { ...d.features.values, ...dist },
      features: d.features,
      items: {
        commitPos: d.commits.filter((c) => c[5] === 1).map((c) => c[0]),
        commitUnsigned: d.commits.filter((c) => c[5] === 0).map((c) => c[0]),
        prPos: d.prs.filter((p) => p[2] === 1).map((p) => p[0]),
        prUnsigned: d.prs.filter((p) => p[2] === 0).map((p) => p[0]),
      },
    });
  }
  return rows;
}

/* ---------------------------------------------------------------- measures */

export function auc(pos: number[], neg: number[]): number {
  if (pos.length === 0 || neg.length === 0) return Number.NaN;
  const all = [...pos.map((s) => [s, 1] as const), ...neg.map((s) => [s, 0] as const)].sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let i = 0;
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]?.[0] === all[i]?.[0]) j++;
    for (let k = i; k <= j; k++) if (all[k]?.[1] === 1) rankSum += (i + j) / 2 + 1;
    i = j + 1;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

/** Highest threshold that still flags at least `recall` of the positives. */
export function thresholdFor(pos: number[], recall: number): number {
  const s = [...pos].sort((a, b) => b - a);
  const k = Math.max(0, Math.ceil(recall * s.length) - 1);
  return s[k] ?? 0.5;
}
const flagged = (xs: number[], t: number) => (xs.length > 0 ? xs.filter((x) => x >= t).length / xs.length : Number.NaN);
const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '–');
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '–');

/* ---------------------------------------------------------------- the repo model */

const PR_IDS = new Set<string>(['prTemplate', 'prBullets', 'prBodyLength', 'textPrs', ...DIST_IDS.filter((id) => id.startsWith('p'))]);
export const SHRINK = { commits: 20, prs: 10 };

export interface Fitted {
  ids: string[];
  mean: number[];
  std: number[];
  beta: number[];
  intercept: number;
}

function stats(rows: RepoRow[], ids: string[]): { mean: number[]; std: number[] } {
  const mean: number[] = [];
  const std: number[] = [];
  for (const id of ids) {
    const v = rows.map((r) => r.values[id]).filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
    const m = v.length > 0 ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    const sd = v.length > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) : 0;
    mean.push(m);
    std.push(sd > 1e-9 ? sd : 1);
  }
  return { mean, std };
}

/** Same transform as featureVector in src/engine/estimate.ts. */
export function vec(r: RepoRow, ids: string[], mean: number[], std: number[]): number[] {
  const sc = r.n / (r.n + SHRINK.commits);
  const sp = r.m / (r.m + SHRINK.prs);
  return ids.map((id, i) => {
    const v = r.values[id];
    if (v === null || v === undefined || !Number.isFinite(v)) return 0;
    const z = Math.max(-4, Math.min(4, (v - (mean[i] ?? 0)) / (std[i] ?? 1)));
    return z * (PR_IDS.has(id) ? sp : sc);
  });
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i] ?? 0]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]?.[c] ?? 0) > Math.abs(M[p]?.[c] ?? 0)) p = r;
    [M[c], M[p]] = [M[p] as number[], M[c] as number[]];
    const piv = M[c]?.[c] ?? 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = (M[r]?.[c] ?? 0) / piv;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) (M[r] as number[])[k] = (M[r]?.[k] ?? 0) - f * (M[c]?.[k] ?? 0);
    }
  }
  return M.map((row, i) => (row[n] ?? 0) / (row[i] ?? 1));
}

export interface Sample {
  x: number[];
  y: number;
  w: number;
}

/** Weighted L2 logistic regression by Newton steps (intercept not penalised). lambda is per unit weight. */
export function logistic(samples: Sample[], d: number, lambda: number): { beta: number[]; intercept: number } {
  const beta = new Array<number>(d + 1).fill(0); // last = intercept
  const W = samples.reduce((s, x) => s + x.w, 0);
  for (let it = 0; it < 30; it++) {
    const g = new Array<number>(d + 1).fill(0);
    const H = Array.from({ length: d + 1 }, () => new Array<number>(d + 1).fill(0));
    for (const s of samples) {
      let z = beta[d] ?? 0;
      for (let j = 0; j < d; j++) z += (beta[j] ?? 0) * (s.x[j] ?? 0);
      const p = 1 / (1 + Math.exp(-z));
      const e = s.w * (p - s.y);
      const h = s.w * p * (1 - p);
      for (let j = 0; j <= d; j++) {
        const xj = j === d ? 1 : (s.x[j] ?? 0);
        (g)[j] = (g[j] ?? 0) + e * xj;
        const row = H[j] as number[];
        for (let k = j; k <= d; k++) row[k] = (row[k] ?? 0) + h * xj * (k === d ? 1 : (s.x[k] ?? 0));
      }
    }
    for (let j = 0; j <= d; j++) for (let k = 0; k < j; k++) (H[j] as number[])[k] = H[k]?.[j] ?? 0;
    for (let j = 0; j < d; j++) {
      (g)[j] = (g[j] ?? 0) + lambda * W * (beta[j] ?? 0);
      (H[j] as number[])[j] = (H[j]?.[j] ?? 0) + lambda * W;
    }
    (H[d] as number[])[d] = (H[d]?.[d] ?? 0) + 1e-9;
    const step = solve(H, g);
    let max = 0;
    for (let j = 0; j <= d; j++) {
      beta[j] = (beta[j] ?? 0) - (step[j] ?? 0);
      max = Math.max(max, Math.abs(step[j] ?? 0));
    }
    if (max < 1e-7) break;
  }
  return { beta: beta.slice(0, d), intercept: beta[d] ?? 0 };
}

export type Weighting = 'current' | 'balanced';
export type MixedMode = 'negative' | 'drop' | 'unknown';

export interface Config {
  name: string;
  ids: string[];
  weighting: Weighting;
  mixed: MixedMode;
  lambda: number;
}

const CURRENT_W: Record<Group, number> = { 'old-human': 0.5, 'modern-low': 1, mixed: 1, 'ai-heavy': 1 };

/** Training samples: group weights (each group's total), and the mixed repos' treatment. */
export function samplesFor(rows: RepoRow[], cfg: Config, mean: number[], std: number[]): Sample[] {
  const used = rows.filter((r) => !(cfg.mixed === 'drop' && r.group === 'mixed'));
  const count = (g: Group) => used.filter((r) => r.group === g).length;
  const gw: Record<Group, number> = { ...CURRENT_W };
  if (cfg.mixed === 'drop') gw.mixed = 0;
  if (cfg.weighting === 'balanced') {
    // The "AI-heavy" side carries as much weight as the "not" side.
    const mixedNeg = cfg.mixed === 'negative' ? gw.mixed : cfg.mixed === 'unknown' ? gw.mixed / 2 : 0;
    const mixedPos = cfg.mixed === 'unknown' ? gw.mixed / 2 : 0;
    gw['ai-heavy'] = gw['old-human'] + gw['modern-low'] + mixedNeg - mixedPos;
  }
  const out: Sample[] = [];
  for (const r of used) {
    const w = (gw[r.group] * used.length) / Math.max(1, count(r.group));
    const x = vec(r, cfg.ids, mean, std);
    if (r.group === 'mixed' && cfg.mixed === 'unknown') {
      // Positive-unlabelled: declared AI is only a minimum, so a mixed repo is half AI-heavy, half not.
      out.push({ x, y: 1, w: w / 2 }, { x, y: 0, w: w / 2 });
    } else {
      out.push({ x, y: r.label, w });
    }
  }
  return out;
}

export function fitConfig(rows: RepoRow[], cfg: Config): Fitted {
  const { mean, std } = stats(rows, cfg.ids);
  const { beta, intercept } = logistic(samplesFor(rows, cfg, mean, std), cfg.ids.length, cfg.lambda);
  return { ids: cfg.ids, mean, std, beta, intercept };
}

export function logitOf(f: Fitted, r: RepoRow): number {
  const x = vec(r, f.ids, f.mean, f.std);
  return f.intercept + x.reduce((s, v, i) => s + v * (f.beta[i] ?? 0), 0);
}

/** Out-of-fold logits for the training repos (folds by owner, as the text model's). */
export function oof(train: RepoRow[], cfg: Config): Map<RepoRow, number> {
  const out = new Map<RepoRow, number>();
  for (let k = 0; k < 5; k++) {
    const fit = fitConfig(
      train.filter((r) => r.fold !== k),
      cfg,
    );
    for (const r of train.filter((x) => x.fold === k)) out.set(r, logitOf(fit, r));
  }
  return out;
}

export interface OpResult {
  auc: number;
  /** Modern-low flagged, averaged over thresholds catching 70%, 75% and 80% of AI-heavy (less noisy). */
  mlAvg: number;
  /** Threshold (logit) that catches 75% of AI-heavy, and what it costs there. */
  t75: number;
  ml75: number;
  mixed75: number;
  old75: number;
  /** At logit 0 (chance 50%). */
  ai50: number;
  ml50: number;
  mixed50: number;
}

export function opResult(scores: Map<RepoRow, number>): OpResult {
  const of = (g: Group) => [...scores].filter(([r]) => r.group === g).map(([, s]) => s);
  const ai = of('ai-heavy');
  const ml = of('modern-low');
  const t75 = thresholdFor(ai, 0.75);
  return {
    auc: auc(ai, [...ml, ...of('mixed'), ...of('old-human')]),
    mlAvg: (flagged(ml, thresholdFor(ai, 0.7)) + flagged(ml, t75) + flagged(ml, thresholdFor(ai, 0.8))) / 3,
    t75,
    ml75: flagged(ml, t75),
    mixed75: flagged(of('mixed'), t75),
    old75: flagged(of('old-human'), t75),
    ai50: flagged(ai, 0),
    ml50: flagged(ml, 0),
    mixed50: flagged(of('mixed'), 0),
  };
}

/* ---------------------------------------------------------------- main */

function main(): void {
  const rows = loadRepoRows();
  const train = rows.filter((r) => r.split === 'train');
  const test = rows.filter((r) => r.split === 'test');
  const by = (list: RepoRow[], g: Group) => list.filter((r) => r.group === g);
  console.log(`repos: train ${String(train.length)}, test ${String(test.length)} (${GROUPS.map((g) => `${g} ${String(by(test, g).length)}`).join(', ')})`);

  /* ---- 1. diagnosis (DIAG=1; it reads test repos, so it never runs during choices) ---- */
  if (process.env.DIAG === '1') diagnose(train, test);
  else console.log('(diagnosis on test repos: DIAG=1)');
  choose(train, test);
}

function diagnose(train: RepoRow[], test: RepoRow[]): void {
  const by = (list: RepoRow[], g: Group) => list.filter((r) => r.group === g);
  console.log('\n## Diagnosis (test repos; shipped model on the dumped signals)');
  const shipped = new Map<RepoRow, number>();
  for (const r of test) shipped.set(r, patternChance(r.features, MODEL).logit);
  const s0 = opResult(shipped);
  console.log(`shipped model: repo AUC (AI-heavy vs rest) ${f3(s0.auc)}; at 50%: AI-heavy caught ${pct(s0.ai50)}, modern-low flagged ${pct(s0.ml50)}, mixed ${pct(s0.mixed50)}`);
  console.log(`  same model, threshold moved to catch 75%: modern-low flagged ${pct(s0.ml75)}, mixed ${pct(s0.mixed75)}, old-human ${pct(s0.old75)} (threshold ${pct(1 / (1 + Math.exp(-s0.t75)))})`);

  // Items: signed vs unsigned-in-modern-low, and unsigned items INSIDE AI-heavy repos.
  const flat = (list: RepoRow[], k: keyof RepoRow['items']) => list.flatMap((r) => r.items[k]);
  const mlTest = by(test, 'modern-low');
  const aiTest = by(test, 'ai-heavy');
  console.log(
    `items (test): commit AUC signed vs modern-low ${f3(auc(flat(test, 'commitPos'), flat(mlTest, 'commitUnsigned')))}; unsigned commits in AI-heavy repos vs modern-low ${f3(auc(flat(aiTest, 'commitUnsigned'), flat(mlTest, 'commitUnsigned')))}`,
  );
  console.log(
    `               PR AUC signed vs modern-low ${f3(auc(flat(test, 'prPos'), flat(mlTest, 'prUnsigned')))}; unsigned PRs in AI-heavy repos vs modern-low ${f3(auc(flat(aiTest, 'prUnsigned'), flat(mlTest, 'prUnsigned')))}`,
  );
  // Single signals at repo level.
  const single = ['textCommits', 'textPrs', 'aiShare', ...DIST_IDS];
  console.log('single signals, repo AUC AI-heavy vs modern-low (train OOF text scores | test):');
  for (const id of single) {
    const v = (list: RepoRow[], g: Group) => by(list, g).map((r) => r.values[id]).filter((x): x is number => x !== null && x !== undefined && Number.isFinite(x));
    console.log(`  ${id.padEnd(14)} ${f3(auc(v(train, 'ai-heavy'), v(train, 'modern-low')))} | ${f3(auc(v(test, 'ai-heavy'), v(test, 'modern-low')))}   (measured: ${String(v(test, 'ai-heavy').length + v(test, 'modern-low').length)})`);
  }

}

function choose(train: RepoRow[], test: RepoRow[]): void {
  /* ---- 2. choices, out of fold on training repos ---- */
  const base = FEATURE_IDS.filter((id) => (MODEL.features[id]?.weight ?? 0) !== 0) as string[];
  const allOld = FEATURE_IDS.filter((id) => !id.startsWith('code')) as string[];
  const dist = [...DIST_IDS] as string[];
  const sets: Record<string, string[]> = {
    shipped: base,
    'shipped+dist': [...base, ...dist],
    'all+dist': [...allOld, ...dist],
    compact: ['aiShare', 'textCommits', 'textPrs', 'cOver85', 'pP75', 'quickSuccession', 'bodyShare', 'bulletBodies', 'agentWords', 'prTemplate', 'shiftPace'],
    'compact-nodist': ['aiShare', 'textCommits', 'textPrs', 'quickSuccession', 'bodyShare', 'bulletBodies', 'agentWords', 'prTemplate', 'shiftPace'],
    'dist+timing': [...dist, 'textCommits', 'textPrs', 'quickSuccession', 'burstShare', 'bodyShare', 'bulletBodies', 'bodyLines', 'agentWords', 'prTemplate', 'prBodyLength', 'shiftPace', 'shiftLength', 'adoptionShift'],
  };
  const results: Array<{ cfg: Config; r: OpResult }> = [];
  for (const [setName, ids] of Object.entries(sets)) {
    for (const weighting of ['current', 'balanced'] as const) {
      for (const mixed of ['negative', 'drop', 'unknown'] as const) {
        for (const lambda of (process.env.LAMBDAS ?? '0.03,0.1,0.3,1,3').split(',').map(Number)) {
          const cfg: Config = { name: `${setName} / ${weighting} / mixed ${mixed} / λ ${String(lambda)}`, ids, weighting, mixed, lambda };
          results.push({ cfg, r: opResult(oof(train, cfg)) });
        }
      }
    }
  }
  // Choice: fewest modern-low repos flagged at 75% AI-heavy caught; ties -> higher AUC.
  results.sort((a, b) => a.r.mlAvg - b.r.mlAvg || b.r.auc - a.r.auc);
  console.log('\n## Out of fold on training repos (best 15 by modern-low flagged at 75% caught)');
  console.log('(sorted by modern-low flagged, averaged at 70/75/80% caught)');
  console.log('config | AUC | modern-low avg | modern-low @75% | mixed @75% | AI-heavy @50% | modern-low @50%');
  for (const { cfg, r } of results.slice(0, 15)) console.log(`${cfg.name} | ${f3(r.auc)} | ${pct(r.mlAvg)} | ${pct(r.ml75)} | ${pct(r.mixed75)} | ${pct(r.ai50)} | ${pct(r.ml50)}`);
  const shippedOof = results.filter((x) => x.cfg.ids === base && x.cfg.weighting === 'current' && x.cfg.mixed === 'negative');
  console.log('shipped signals, shipped weighting (for comparison):');
  for (const { cfg, r } of shippedOof) console.log(`  ${cfg.name} | ${f3(r.auc)} | ${pct(r.mlAvg)} | ${pct(r.ml75)} | ${pct(r.mixed75)} | ${pct(r.ai50)} | ${pct(r.ml50)}`);

  const best = results[0];
  if (!best) return;
  const oofScores = oof(train, best.cfg);
  writeFileSync(
    '.cache/estimate/repo-level.json',
    JSON.stringify({ best: { ...best.cfg, oof: best.r }, top: results.slice(0, 30).map((x) => ({ name: x.cfg.name, ...x.r })) }, null, 1),
  );
  if (process.env.TEST !== '1') {
    console.log('\n(test repos not scored: TEST=1 to score the chosen config once)');
    return;
  }
  const fit = fitConfig(train, best.cfg);
  const t = new Map<RepoRow, number>();
  for (const r of test) t.set(r, logitOf(fit, r));
  const tr = opResult(t);
  console.log(`\n## Test repos, chosen config ${best.cfg.name}: AUC ${f3(tr.auc)}; at raw 50%: AI-heavy ${pct(tr.ai50)}, modern-low ${pct(tr.ml50)}, mixed ${pct(tr.mixed50)}`);
  const summary = report(oofScores, t, SITE_RECALL);
  if (process.env.WRITE === '1') writeModel(train, test, fit, fitCalibration(oofScores, thresholdFor([...oofScores].filter(([r]) => r.group === 'ai-heavy').map(([, x]) => x), SITE_RECALL)), summary);
}

/** Write src/engine/estimate-model.json and check the engine reproduces this script's numbers. */
function writeModel(train: RepoRow[], test: RepoRow[], fit: Fitted, cal: Calibration, summary: ReportSummary): void {
  const r4 = (x: number) => Math.round(x * 10000) / 10000;
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) {
    const i = fit.ids.indexOf(id);
    features[id] = i >= 0 ? { mean: r4(fit.mean[i] ?? 0), std: r4(fit.std[i] ?? 1), weight: r4(fit.beta[i] ?? 0) } : { mean: 0, std: 1, weight: 0 };
  }
  const site = summary.table.find((x) => x.name.startsWith('balanced'));
  const model: EstimateModel = {
    version: 5,
    intercept: r4(fit.intercept),
    features,
    accuracy: site ? Math.round(((site.ai + (1 - site.ml) + (1 - site.mixed)) / 3) * 1000) / 1000 : null,
    testRepos: test.length,
    trainRepos: train.length,
    lowProofCap: true,
    calibration: { t: r4(cal.t), lo: r4(cal.lo), hi: r4(cal.hi) },
    heldOut: site ? { aiCaught: r4(site.ai), modernFlagged: r4(site.ml), mixedFlagged: r4(site.mixed), oldFlagged: r4(site.old) } : undefined,
  };
  writeFileSync('src/engine/estimate-model.json', `${JSON.stringify(model, null, 2)}
`);
  // Same numbers from the engine's own code (rounded weights): the largest difference in percent.
  let worst = 0;
  for (const r of test) {
    const f: Features = { ...r.features, values: { ...r.features.values, ...(r.values as Features['values']) } };
    const engine = patternChance(f, model).chance;
    const here = calibrated(cal, logitOf(fit, r));
    worst = Math.max(worst, Math.abs(engine - here));
  }
  console.log(`wrote src/engine/estimate-model.json; engine vs script, largest difference: ${(worst * 100).toFixed(2)} points`);
  writeDoc(test, fit, cal, summary);
}

/** The site's 50% point: catch this share of AI-heavy TRAINING repos out of fold (75% + a margin, set before testing). */
export const SITE_RECALL = 0.78;

export interface Calibration {
  /** Raw logit that maps to 50%. */
  t: number;
  /** Slopes below and above t: calibrated logit = slope * (raw - t). */
  lo: number;
  hi: number;
}

/** Fit each side's slope by weighted maximum likelihood (every repo weight 1: the natural mix). */
export function fitCalibration(scores: Map<RepoRow, number>, t: number): Calibration {
  const side = (below: boolean) => {
    const xs = [...scores].filter(([, s]) => (below ? s < t : s >= t)).map(([r, s]) => ({ d: s - t, y: r.label }));
    let a = 1;
    for (let it = 0; it < 50; it++) {
      let g = 0;
      let h = 1e-9;
      for (const x of xs) {
        const p = 1 / (1 + Math.exp(-a * x.d));
        g += (p - x.y) * x.d;
        h += p * (1 - p) * x.d * x.d;
      }
      const step = g / h;
      a = Math.max(0.05, a - step);
      if (Math.abs(step) < 1e-8) break;
    }
    return a;
  };
  return { t, lo: side(true), hi: side(false) };
}

export const calibrated = (c: Calibration, raw: number) => 1 / (1 + Math.exp(-(raw < c.t ? c.lo : c.hi) * (raw - c.t)));

interface OpRow { name: string; trainRecall: number; ai: number; ml: number; mixed: number; old: number }
interface CalBand { lo: number; hi: number; n: number; meanP: number; actual: number }
interface ReportSummary { table: OpRow[]; cal: Calibration; calTrain: CalBand[]; calTest: CalBand[] }

function report(oofScores: Map<RepoRow, number>, testScores: Map<RepoRow, number>, siteRecall: number): ReportSummary {
  const ofG = (m: Map<RepoRow, number>, g: Group) => [...m].filter(([r]) => r.group === g).map(([, s]) => s);
  const aiTrain = ofG(oofScores, 'ai-heavy');
  console.log('\n## Operating points (threshold chosen on training repos out of fold; numbers on test repos)');
  console.log('setting | catches (train, OOF) | AI-heavy caught | modern-low flagged | mixed flagged | old-human flagged');
  const points: Array<{ name: string; recall: number }> = [
    { name: 'very cautious', recall: 0.6 },
    { name: 'cautious', recall: 0.7 },
    { name: 'balanced (site)', recall: siteRecall },
    { name: 'aggressive', recall: 0.85 },
    { name: 'very aggressive', recall: 0.9 },
  ];
  const table = points.map((p) => {
    const th = thresholdFor(aiTrain, p.recall);
    const row = { name: p.name, trainRecall: p.recall, ai: flagged(ofG(testScores, 'ai-heavy'), th), ml: flagged(ofG(testScores, 'modern-low'), th), mixed: flagged(ofG(testScores, 'mixed'), th), old: flagged(ofG(testScores, 'old-human'), th) };
    console.log(`${row.name} | ${pct(row.trainRecall)} | ${pct(row.ai)} | ${pct(row.ml)} | ${pct(row.mixed)} | ${pct(row.old)}`);
    return row;
  });
  const cal = fitCalibration(oofScores, thresholdFor(aiTrain, siteRecall));
  console.log(`calibration: t ${f3(cal.t)}, slope below ${f3(cal.lo)}, above ${f3(cal.hi)}`);
  const bands = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0001];
  const calTable = (m: Map<RepoRow, number>, label: string) => {
    console.log(`calibration, ${label}: band | repos | mean likelihood | actually AI-heavy | (modern-low, mixed, AI-heavy, old)`);
    const rowsOut = [];
    for (let i = 0; i + 1 < bands.length; i++) {
      const lo = bands[i] ?? 0;
      const hi = bands[i + 1] ?? 1;
      const xs = [...m].map(([r, s]) => ({ r, p: calibrated(cal, s) })).filter((x) => x.p >= lo && x.p < hi);
      const meanP = xs.reduce((a, x) => a + x.p, 0) / Math.max(1, xs.length);
      const actual = xs.filter((x) => x.r.label === 1).length / Math.max(1, xs.length);
      const n = (g: Group) => xs.filter((x) => x.r.group === g).length;
      console.log(`  ${pct(lo)}–${pct(Math.min(1, hi))} | ${String(xs.length)} | ${pct(meanP)} | ${xs.length ? pct(actual) : '–'} | ${String(n('modern-low'))}, ${String(n('mixed'))}, ${String(n('ai-heavy'))}, ${String(n('old-human'))}`);
      rowsOut.push({ lo, hi: Math.min(1, hi), n: xs.length, meanP, actual });
    }
    return rowsOut;
  };
  const calTrain = calTable(oofScores, 'training repos out of fold');
  const calTest = calTable(testScores, 'TEST repos');
  writeFileSync('.cache/estimate/repo-level-test.json', JSON.stringify({ table, cal, calTrain, calTest }, null, 1));
  return { table, cal, calTrain, calTest };
}

const DOC = 'docs/estimate-validation.md';
const START = '<!-- round2:start -->';
const END = '<!-- round2:end -->';

/** The "Round 2" section at the top of docs/estimate-validation.md (between markers; train.ts keeps it). */
function writeDoc(test: RepoRow[], fit: Fitted, cal: Calibration, summary: ReportSummary): void {
  // Before: the model shipped before round 2, at its own 50%, on the same test repos, with the
  // text scores of the text model it shipped with (the plain dump, not the PU one).
  const before = JSON.parse(readFileSync('.cache/estimate/model-before-round2.json', 'utf8')) as EstimateModel;
  const ofG = (g: Group) => test.filter((r) => r.group === g);
  const plainTest = loadRepoRows('.cache/estimate/itemscores').filter((r) => r.split === 'test');
  const flagBefore = (g: Group) => flagged(plainTest.filter((r) => r.group === g).map((r) => patternChance(r.features, before).chance), 0.5);
  const flagAfter = (g: Group) => flagged(ofG(g).map((r) => calibrated(cal, logitOf(fit, r))), 0.5);
  const site = summary.table.find((x) => x.name.startsWith('balanced'));
  const groupRows = GROUPS.map((g) => `| ${g} | ${String(ofG(g).length)} | ${pct(flagBefore(g))} | ${pct(flagAfter(g))} |`).join('\n');
  const opRows = summary.table.map((x) => `| ${x.name} | ${pct(x.trainRecall)} | ${pct(x.ai)} | ${pct(x.ml)} | ${pct(x.mixed)} | ${pct(x.old)} |`).join('\n');
  const calRows = (rows: typeof summary.calTest) => rows.map((b) => `| ${pct(b.lo)}–${pct(b.hi)} | ${String(b.n)} | ${b.n ? pct(b.meanP) : '–'} | ${b.n ? pct(b.actual) : '–'} |`).join('\n');
  const weights = fit.ids
    .map((id, i) => ({ id, w: fit.beta[i] ?? 0 }))
    .sort((a, b) => Math.abs(b.w) - Math.abs(a.w))
    .map((x) => `${x.id} ${x.w >= 0 ? '+' : ''}${x.w.toFixed(3)}`)
    .join(', ');
  const section = `${START}
## Round 2 (December 2026): the AI likelihood

**AI-heavy caught: ${pct(site?.ai ?? Number.NaN)} (target ≥75%) · modern human falsely flagged: ${pct(site?.ml ?? Number.NaN)}**
(mixed repos flagged: ${pct(site?.mixed ?? Number.NaN)}; pre-2021 repos flagged: ${pct(site?.old ?? Number.NaN)}).

Held-out test repos (owners never used in training), patterns alone (signatures, declarations and
agent-branch names hidden). "Caught" / "flagged" = AI likelihood 50% or more. AI-heavy = 30% or more of
commits or merged PRs carry declared AI use; mixed repos' labels are fuzzy (declared AI is only a minimum).
Made by \`DUMP=1 PU=0.3 npx tsx scripts/estimate/train.ts\` (text model, item scores) then
\`WRITE=1 TEST=1 npx tsx scripts/estimate/repo-level.ts\` (repo model, calibration, this section).

| Group | Test repos | Flagged before (published model, its 50%) | Flagged after |
|---|---|---|---|
${groupRows}

### Where the signal was lost

- The published model already ranked repos well (AUC 0.84 on these test repos), but its 50% line sat
  too high: training gave the human side 2.5 times the weight of the AI-heavy side, so it caught 48%.
- The spread of item scores (top quartile, share of very AI-like messages, per-author highs) is only a
  little better than the plain average; unsigned commits inside AI-heavy repos look like human ones
  (AUC 0.51), so the signal sits in the items that carry proof.
- What helped: (1) the decision line, set on training repos and calibrated; (2) positive-unlabelled
  text training: unsigned commits and PRs in AI-heavy and mixed training repos count as "unknown"
  (30% AI, 70% human) instead of being left out. Held-out ranking 0.83 -> 0.85, and at about 79% caught it
  flags 22% of modern human repos instead of about 30%.

### Operating points

Each threshold is chosen on training repos (out of fold): the share of AI-heavy training repos it
catches. Numbers are test repos. The site's 50% point is "balanced": the most cautious setting that
catches at least 75% of AI-heavy training repos, plus a 3-point margin for new repos (set before testing).

| Setting | Catches (training) | AI-heavy caught | Modern human flagged | Mixed flagged | Pre-2021 flagged |
|---|---|---|---|---|---|
${opRows}

### Calibration (test repos)

When the likelihood says X, how many such repos were AI-heavy. Fitted on training repos out of fold
(two slopes around the 50% point: ${cal.lo.toFixed(2)} below, ${cal.hi.toFixed(2)} above).

| Likelihood band | Test repos | Mean likelihood | Actually AI-heavy |
|---|---|---|---|
${calRows(summary.calTest)}

Training repos, out of fold:

| Likelihood band | Repos | Mean likelihood | Actually AI-heavy |
|---|---|---|---|
${calRows(summary.calTrain)}

Repo model: logistic regression on ${String(fit.ids.length)} signals (${weights}).

### Code signals (step 5): tried, switched off

\`scripts/estimate/code-eval.ts\`, on 50 sampled diffs per repo (\`scripts/estimate/code-corpus.ts\`; 224 repos with
10+ usable samples: 142 training, 82 test). Tree-sitter structure (function length, nesting, branching, try/except
share, repeated shapes, comments, docstrings, placeholders, textbook names), per-author shift vs the author's own
earlier code (B), duplication and over-defensive guards (G), each as recent minus older. No single signal separates
AI-heavy from modern human repos (AUC 0.35–0.62 on training repos). Out of fold the best code set ties the model
without code (AUC 0.867 vs 0.865, modern human flagged 9% both). Test repos, scored once: AI-heavy caught 76% → 78%
(one repo of 45), modern human 7% → 7%, mixed 20% → 20%, AUC 0.867 both. One repo is noise, and code would make Deep
and Max give a different number than Standard, so they stay off. Churn and test symmetry: not measurable from the
corpus (it keeps added lines of non-test files only).
${END}`;
  let doc = readFileSync(DOC, 'utf8');
  const a = doc.indexOf(START);
  const b = doc.indexOf(END);
  if (a >= 0 && b > a) doc = doc.slice(0, a) + section + doc.slice(b + END.length);
  else {
    const at = doc.indexOf('## Headline');
    doc = at >= 0 ? `${doc.slice(0, at)}${section}\n\n${doc.slice(at)}` : `${doc}\n\n${section}\n`;
  }
  writeFileSync(DOC, doc);
  console.log(`wrote the round 2 section into ${DOC}`);
}

if (process.argv[1]?.endsWith('repo-level.ts')) main();
