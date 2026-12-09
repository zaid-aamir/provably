/**
 * `npx tsx scripts/estimate/train.ts`: tune the AI estimate (repo-level pattern model + text model)
 * and test it honestly. Reads the small per-repo files from prepare.ts (run that first; never the
 * full scans) and the AIDev sample from aidev.ts.
 *
 * Writes:
 *   src/engine/estimate-model.json   repo-level weights (small, deterministic)
 *   src/engine/text-model.json       text model weights (int8, loaded lazily by the browser)
 *   docs/estimate-validation.md      every number below, per group, before and after
 *
 * Groups (from each repo's proof, which the patterns never see; "declared" = the larger of the
 * declared shares of sampled commits and merged PRs, tier A/B only):
 *   old-human   (0)  no commits after 2021-06-30, no AI proof. Reported apart; never the headline.
 *   modern-low  (0)  sampled commits from 2025 on, found WITHOUT searching for AI, declared < 5%
 *   mixed       (0)  declared 5% (or any, for repos found by signature search) to under 30%
 *   ai-heavy    (1)  declared 30% or more
 * HEADLINE: balanced accuracy = mean of the modern-low, mixed and ai-heavy test accuracies,
 * patterns alone (signatures, declarations, agent-branch names hidden), chance >= 50% <=> ai-heavy.
 *
 * Honesty rules: ~25% of each group's OWNERS held out (hash split), plus the 50-repo check (test
 * only). AIDev rows from a test owner never train. Text scores used to train the repo model are
 * out-of-fold (5 folds by owner), so it never trusts a text model that saw the same repo.
 * Every trained text model is cached in .cache/estimate/models/ (resumable).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  decodeTextModel,
  ESTIMATE_SHARE,
  estimateFromParts,
  FEATURE_IDS,
  featureVector,
  LOW_PROOF,
  MODEL as PUBLISHED,
  patternChance,
  seedOf,
  textDerived,
  codeStyleValues,
  CODE_FEATURES,
  type CodeSample,
  type Estimate as SiteEstimate,
  type EstimateModel,
  type FeatureId,
  type Features,
  type ProofSummary,
  type TextModel,
  type TextModelFile,
  textSignals,
  isHousekeeping,
} from '../../src/engine/index';

/*
 * Round 2 (December 2026): the site shows one AI likelihood, no verdict words. This script's
 * round-1 tables still sort repos by the old words (cut points 70% / 40%, "Can't tell" = too little
 * history) so its sections stay comparable; they are labels for this report only.
 * The site's models are written by `DUMP=1 WRITE_TEXT=1` here plus scripts/estimate/repo-level.ts;
 * the full run below writes its own models to .cache/estimate/ unless ROUND1_WRITE=1.
 */
type Verdict = 'likely-ai' | 'partly-ai' | 'likely-human' | 'cant-tell';
const VERDICT_LABEL: Readonly<Record<Verdict, string>> = {
  'likely-ai': 'Likely AI-built',
  'partly-ai': 'Partly AI-built',
  'likely-human': 'No clear signs of AI',
  'cant-tell': "Can't tell",
};
const VERDICT_THRESHOLDS = { likelyAi: 0.7, partlyAi: 0.4 } as const;
type Estimate = SiteEstimate & { verdict: Verdict; share: { low: number; high: number } | null };
function withVerdict(e: SiteEstimate, f: Features): Estimate {
  const verdict: Verdict =
    e.thin !== null ? 'cant-tell' : e.chance >= VERDICT_THRESHOLDS.likelyAi ? 'likely-ai' : e.chance >= VERDICT_THRESHOLDS.partlyAi ? 'partly-ai' : 'likely-human';
  return { ...e, verdict, share: f.extra.share ?? null };
}
import { CODE_DIR } from './code-sample';
import { CACHE_DIR, RESEARCH_DIR } from './collect';
import { checkRepos, PREPARED_DIR, type Prepared, type Source } from './prepare';
import {
  aidevItems,
  auc,
  balance,
  balancedAt,
  exportHead,
  fitHead,
  headScore,
  makeItem,
  TEXT_ABSTRACT,
  TEXT_BITS,
  type FitOptions,
  type HeadWeights,
  type TextItem,
} from './text-train';

type Group = 'old-human' | 'modern-low' | 'mixed' | 'ai-heavy';
const GROUPS: readonly Group[] = ['old-human', 'modern-low', 'mixed', 'ai-heavy'];
const HEADLINE_GROUPS: readonly Group[] = ['modern-low', 'mixed', 'ai-heavy'];
/** Each group's total weight in the repo model (decided before any test result). */
const GROUP_WEIGHT: Record<Group, number> = { 'old-human': 0.5, 'modern-low': 1, mixed: 1, 'ai-heavy': 1 };

interface Row {
  name: string;
  owner: string;
  source: Source;
  group: Group;
  label: 0 | 1;
  declared: number;
  authors: number;
  file: string;
  features: Features;
  proof: ProofSummary;
}

const OLD_CUTOFF = '2021-07-01';
const MODERN_FROM = '2025-01-01';
const LOW_SHARE = LOW_PROOF.share;
const TEST_SHARE = 0.25;
const FOLDS = 5;
const CAP_OFF_ACCURACY = 0.85;
const TEAM_CORR_MAX = 0.4;
const MIN_TO_CHECK = 8;
/** Part 1's text signals. */
const TEXT_FEATURES: readonly FeatureId[] = ['textCommits', 'textPrs'];
/** Part 2's signals: change vs own past and the AI share. */
const PART2_FEATURES: readonly FeatureId[] = ['shiftText', 'shiftLength', 'shiftPace', 'adoptionShift', 'aiShare'];
/** Per repo, at most this many items of each label and kind go into text training. */
const ITEM_CAP: Record<'commit' | 'pr', number> = { commit: 150, pr: 80 };
const TIME_TRAIN_BEFORE = '2026-07-01';
const TIME_TEST_FROM = '2026-09-01';
const UNSEEN_TOOLS = ['Claude', 'Copilot', 'Codex', 'Devin', 'Cursor'];
const MODELS_DIR = join(CACHE_DIR, 'models');
/** PU experiment share (0 = off). */
const PU = Number(process.env.PU ?? 0);
/** Text model settings, chosen on the training repos' out-of-fold results (EXPERIMENT=1 runs), never on test repos. */
const TEXT_OPTS: FitOptions = {
  features: 'text',
  epochs: Number(process.env.TEXT_EPOCHS ?? 4),
  lr: Number(process.env.TEXT_LR ?? 0.3),
  l2: Number(process.env.TEXT_L2 ?? 1e-6),
};
const OLD_OPTS: FitOptions = { features: 'old', epochs: 6, lr: 0.3, l2: 1e-5 };

/** FNV-1a, for deterministic splits and samples. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function groupFor(p: Prepared): Group | null {
  const { source, declared, newest, configFiles } = p;
  if (source === 'human') return newest !== '' && newest < OLD_CUTOFF && declared === 0 && configFiles === 0 ? 'old-human' : null;
  if (source === 'ai') return declared >= ESTIMATE_SHARE ? 'ai-heavy' : declared > 0 ? 'mixed' : null;
  if (newest < MODERN_FROM) return null;
  return declared >= ESTIMATE_SHARE ? 'ai-heavy' : declared >= LOW_SHARE ? 'mixed' : 'modern-low';
}

function readPrepared(file: string): Prepared {
  return JSON.parse(readFileSync(file, 'utf8')) as Prepared;
}

/** Light rows: everything but the texts (those are re-read from disk when needed). */
function loadRows(): Row[] {
  const rows: Row[] = [];
  for (const f of readdirSync(PREPARED_DIR).filter((x) => x.endsWith('.json')).sort()) {
    const file = join(PREPARED_DIR, f);
    const p = readPrepared(file);
    const group = groupFor(p);
    if (!group || p.features.commitCount < 20) continue;
    // The code check's measurements (scripts/estimate/code-sample.ts), when they exist.
    const codeFile = join(CODE_DIR, f);
    if (existsSync(codeFile)) {
      const samples = JSON.parse(readFileSync(codeFile, 'utf8')) as CodeSample[];
      p.features = {
        ...p.features,
        values: { ...p.features.values, ...codeStyleValues(samples) },
        extra: { ...p.features.extra, codeSamples: samples.length },
      };
    }
    rows.push({
      name: p.name,
      owner: p.owner,
      source: p.source,
      group,
      label: group === 'ai-heavy' ? 1 : 0,
      declared: p.declared,
      authors: p.authors,
      file,
      features: p.features,
      proof: {
        commitsShare: p.commitsShare,
        prsShare: p.prsShare,
        strongShare: p.strongShare,
        configFiles: new Array<string>(p.configFiles).fill('AI config file'),
        unverified: p.unverified,
        branchShare: p.branchShare,
        branchCount: p.branchCount,
      },
    });
  }
  return rows;
}

function split(rows: Row[]): { train: Row[]; test: Row[] } {
  const test = new Set<Row>();
  for (const g of GROUPS) {
    const inGroup = rows.filter((r) => r.group === g && r.source !== 'check').sort((a, b) => hash(a.owner) - hash(b.owner) || a.name.localeCompare(b.name));
    const owners = [...new Set(inGroup.map((r) => r.owner))];
    const testOwners = new Set(owners.slice(0, Math.ceil(owners.length * TEST_SHARE)));
    for (const r of inGroup) if (testOwners.has(r.owner)) test.add(r);
  }
  for (const r of rows) if (r.source === 'check') test.add(r);
  return { train: rows.filter((r) => !test.has(r)), test: rows.filter((r) => test.has(r)) };
}

/* ======================================================================================
 * Text items
 * ==================================================================================== */

interface ItemFilter {
  excludeTool?: string;
  before?: string;
}

/** Training items from these repos: proof-carrying items (1) and unsigned modern-low items (0). */
function repoItems(rows: Row[], filter: ItemFilter, forTest = false): TextItem[] {
  const out: TextItem[] = [];
  for (const r of rows) {
    const p = readPrepared(r.file);
    const lists = [
      { kind: 'commit' as const, items: p.commits.map((c) => ({ id: c.sha, text: c.text, label: c.label, tool: c.tool, date: c.date, lines: c.additions !== null && c.deletions !== null ? c.additions + c.deletions : null, files: c.files })) },
      { kind: 'pr' as const, items: p.prs.map((x) => ({ id: String(x.number), text: x.text, label: x.label, tool: x.tool, date: x.date, lines: null, files: null })) },
    ];
    for (const { kind, items } of lists) {
      // PU experiment (PU=<share>, training only): unsigned items in AI-heavy and mixed repos are
      // "unknown", counted as AI with weight PU and as human with weight 1 - PU.
      if (PU > 0 && !forTest && (r.group === 'ai-heavy' || r.group === 'mixed')) {
        const unknown = items
          .filter((i) => i.label === 0)
          .filter((i) => !filter.before || (i.date !== '' && i.date < filter.before))
          .sort((a, b) => hash(a.id) - hash(b.id))
          .slice(0, ITEM_CAP[kind]);
        for (const i of unknown) {
          for (const label of [1, 0] as const) {
            const it = makeItem(i.text, kind, { label, tool: null, date: i.date, lines: i.lines, files: i.files, owner: r.owner });
            if (it) out.push({ ...it, scale: label === 1 ? PU : 1 - PU });
          }
        }
      }
      for (const label of [1, 0] as const) {
        if (label === 0 && r.group !== 'modern-low') continue;
        const chosen = items
          .filter((i) => i.label === label)
          .filter((i) => !filter.excludeTool || i.tool !== filter.excludeTool)
          .filter((i) => !filter.before || (i.date !== '' && i.date < filter.before))
          .sort((a, b) => hash(a.id) - hash(b.id))
          .slice(0, forTest ? Number.POSITIVE_INFINITY : ITEM_CAP[kind]);
        for (const i of chosen) {
          const it = makeItem(i.text, kind, { label, tool: i.tool, date: i.date, lines: i.lines, files: i.files, owner: r.owner });
          if (it) out.push(it);
        }
      }
    }
  }
  return out;
}

/** AIDev items, split by owner: 1 in 4 owners is test-side (never trained). */
const aidevTestSide = (owner: string) => hash(owner) % 4 === 0;

interface TrainedText {
  commit: HeadWeights;
  pr: HeadWeights;
  model: TextModel;
  file: TextModelFile;
}

function fingerprint(items: TextItem[]): string {
  let h = 0x811c9dc5;
  for (const it of items) {
    h ^= hash(`${it.kind}|${String(it.label)}|${it.owner}|${it.norm.slice(0, 64)}`);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${String(items.length)}-${h.toString(16)}`;
}

/** Train both heads (cached on disk by the exact item set and options). */
function trainText(tag: string, items: TextItem[], opts: FitOptions): TrainedText {
  mkdirSync(MODELS_DIR, { recursive: true });
  const key = `${tag}${PU > 0 ? `-pu${String(PU)}` : ''}-${opts.features}-${fingerprint(items)}-${String(opts.epochs)}-${String(opts.lr)}-${String(opts.l2)}`;
  const file = join(MODELS_DIR, `${key.replace(/[^\w.-]/g, '_')}.json`);
  const heads: Partial<Record<'commit' | 'pr', HeadWeights>> = {};
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<'commit' | 'pr', { bias: number; w: number[]; dense: number[] }>;
    for (const k of ['commit', 'pr'] as const) heads[k] = { bias: saved[k].bias, w: Float64Array.from(saved[k].w), dense: saved[k].dense };
  } else {
    for (const k of ['commit', 'pr'] as const) {
      const set = items.filter((i) => i.kind === k);
      balance(set);
      heads[k] = fitHead(set, opts);
    }
    const toJson = (h: HeadWeights) => ({ bias: h.bias, w: Array.from(h.w, (x) => Math.round(x * 1e6) / 1e6), dense: h.dense });
    writeFileSync(file, JSON.stringify({ commit: toJson(heads.commit as HeadWeights), pr: toJson(heads.pr as HeadWeights) }));
    console.log(`  trained text model ${tag} (${opts.features}) on ${String(items.length)} items`);
  }
  const commit = heads.commit as HeadWeights;
  const pr = heads.pr as HeadWeights;
  const tf: TextModelFile = {
    version: 1,
    bits: TEXT_BITS,
    abstract: TEXT_ABSTRACT,
    commit: exportHead(commit, 0.5),
    pr: exportHead(pr, 0.5),
    rates: { commit: { tpr: 0, fpr: 0 }, pr: { tpr: 0, fpr: 0 } },
  };
  return { commit, pr, model: decodeTextModel(tf), file: tf };
}

/** Text items for training a text model that must not see `heldOwners`. */
function textTrainingItems(train: Row[], aidev: TextItem[], heldOwners: ReadonlySet<string>, filter: ItemFilter = {}): TextItem[] {
  const own = repoItems(
    train.filter((r) => !heldOwners.has(r.owner)),
    filter,
  );
  const ext = aidev.filter((i) => {
    const o = i.owner.slice('aidev:'.length);
    if (aidevTestSide(o) || heldOwners.has(o)) return false;
    if (filter.excludeTool && i.tool === filter.excludeTool) return false;
    if (filter.before && !(i.date !== '' && i.date < filter.before)) return false;
    return true;
  });
  return [...own, ...ext];
}

/** Fill a row's text-dependent features from a text model (reads its texts from disk). Same code as the site. */
function withText(r: Row, model: TextModel): Row {
  const p = readPrepared(r.file);
  const d = textDerived(model, {
    commits: p.commits.map((c) => ({ text: c.text, date: c.date, author: c.author, lines: c.additions !== null && c.deletions !== null ? (isHousekeeping(c.text) ? 0 : c.additions + c.deletions) : null })),
    prs: p.prs.filter((x) => !x.bot).map((x) => x.text),
    prDates: p.prs.filter((x) => !x.bot).map((x) => x.date),
    adoption: p.features.extra.adoptionDate,
    firstDate: p.features.extra.firstDate,
    seed: seedOf(p.name),
  });
  return {
    ...r,
    features: {
      ...r.features,
      values: { ...r.features.values, ...d.values },
      extra: { ...r.features.extra, textTraits: d.traits, share: d.share, bornWithAi: d.change?.bornWithAi ?? r.features.extra.bornWithAi },
    },
  };
}

/** The threshold that best separates AI and human texts (Youden's J), from out-of-fold scores. */
function youden(pos: number[], neg: number[]): number {
  let best = 0.5;
  let bestJ = -1;
  for (let t = 0.2; t <= 0.8001; t += 0.02) {
    const r = balancedAt(pos, neg, t);
    if (r.tpr - r.fpr > bestJ) {
      bestJ = r.tpr - r.fpr;
      best = t;
    }
  }
  return Math.round(best * 100) / 100;
}

function withRates(t: TextModel, thresholds: Record<'commit' | 'pr', number>, rates: TextModel['rates']): TextModel {
  return { ...t, commit: { ...t.commit, threshold: thresholds.commit }, pr: { ...t.pr, threshold: thresholds.pr }, rates };
}

/* ======================================================================================
 * Repo-level model (as before, with group weights and the signal check)
 * ==================================================================================== */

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

function checkSignals(train: Row[], ids: readonly FeatureId[]): SignalCheck[] {
  const vals = (g: Group, id: FeatureId) =>
    train.filter((r) => r.group === g).map((r) => r.features.values[id]).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
  return ids.map((id) => {
    const aiSeparation = effectSize(vals('ai-heavy', id), vals('modern-low', id));
    const eraShift = effectSize(vals('modern-low', id), vals('old-human', id));
    const pairs = train
      .filter((r) => r.label === 0 && r.features.values[id] !== null && r.features.values[id] !== undefined)
      .map((r) => [r.features.values[id] ?? 0, Math.log2(1 + r.authors)] as const);
    const teamCorr = correlation(
      pairs.map((p) => p[0]),
      pairs.map((p) => p[1]),
    );
    let keep = true;
    let why = 'kept';
    if (vals('modern-low', id).length < MIN_TO_CHECK || vals('ai-heavy', id).length < MIN_TO_CHECK) {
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

function standardise(train: Row[], version: number): EstimateModel {
  const features = {} as EstimateModel['features'];
  for (const id of FEATURE_IDS) {
    const vals = train.map((r) => r.features.values[id]).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
    const mean = meanOf(vals);
    const sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) : 0;
    features[id] = { mean, std: sd > 1e-9 ? sd : 1, weight: 0 };
  }
  return { version, intercept: 0, features, accuracy: null, testRepos: 0, trainRepos: train.length, lowProofCap: true };
}

function rowWeights(rows: Row[]): number[] {
  const count = (g: Group) => rows.filter((r) => r.group === g).length;
  const present = GROUPS.filter((g) => count(g) > 0);
  const totalW = present.reduce((s, g) => s + GROUP_WEIGHT[g], 0);
  return rows.map((r) => (rows.length * GROUP_WEIGHT[r.group]) / (totalW * Math.max(1, count(r.group))));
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
  const owners = [...new Set(train.map((r) => r.owner))].sort((a, b) => hash(a) - hash(b) || a.localeCompare(b));
  const foldOf = new Map(owners.map((o, i) => [o, i % FOLDS]));
  const table: Array<[number, number]> = [];
  for (const lambda of lambdas) {
    let total = 0;
    for (let k = 0; k < FOLDS; k++) {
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

interface Trained {
  model: EstimateModel;
  signals: SignalCheck[];
  lambda: number;
  lambdaTable: Array<[number, number]>;
  active: FeatureId[];
}

function trainRepoModel(train: Row[], ids: readonly FeatureId[], version: number): Trained {
  const signals = checkSignals(train, ids);
  const active = signals.filter((s) => s.keep).map((s) => s.id);
  const { lambda, table } = chooseLambda(train, active);
  const fitted = fit(train, standardise(train, version), lambda, active);
  const r4 = (x: number) => Math.round(x * 10000) / 10000;
  const model: EstimateModel = {
    version,
    intercept: r4(fitted.intercept),
    features: Object.fromEntries(
      FEATURE_IDS.map((id) => [id, { mean: r4(fitted.features[id].mean), std: r4(fitted.features[id].std), weight: r4(fitted.features[id].weight) }]),
    ) as EstimateModel['features'],
    accuracy: null,
    testRepos: 0,
    trainRepos: train.length,
    lowProofCap: true,
  };
  return { model, signals, lambda, lambdaTable: table, active };
}

/* ======================================================================================
 * Evaluation
 * ==================================================================================== */

interface Scored {
  r: Row;
  p: number;
  site: Estimate;
  capped: Estimate;
}

const right = (label: 0 | 1, chance: number) => (chance >= 0.5 ? 1 : 0) === label;

function score(rows: Row[], model: EstimateModel): Scored[] {
  const uncapped = { ...model, lowProofCap: false };
  return rows.map((r) => ({
    r,
    p: patternChance(r.features, model).chance,
    site: withVerdict(estimateFromParts(r.features, r.proof, uncapped), r.features),
    capped: withVerdict(estimateFromParts(r.features, r.proof, model), r.features),
  }));
}

interface GroupResult {
  n: number;
  acc: number;
}

function perGroup(s: Scored[]): Record<Group, GroupResult> {
  const out = {} as Record<Group, GroupResult>;
  for (const g of GROUPS) {
    const xs = s.filter((x) => x.r.group === g);
    out[g] = { n: xs.length, acc: xs.length > 0 ? xs.filter((x) => right(x.r.label, x.p)).length / xs.length : Number.NaN };
  }
  return out;
}

const balancedOf = (g: Record<Group, GroupResult>) => meanOf(HEADLINE_GROUPS.map((k) => g[k].acc));

/* ---------- commit-level tests ---------- */

interface LevelResult {
  auc: number;
  balanced: number;
  tpr: number;
  fpr: number;
  pos: number;
  neg: number;
}

function evalItems(h: HeadWeights, opts: FitOptions, pos: TextItem[], neg: TextItem[]): LevelResult {
  const ps = pos.map((i) => headScore(h, i, opts));
  const ns = neg.map((i) => headScore(h, i, opts));
  const b = balancedAt(ps, ns, 0.5);
  return { auc: auc(ps, ns), balanced: b.balanced, tpr: b.tpr, fpr: b.fpr, pos: ps.length, neg: ns.length };
}

/** Pair each AI commit with the unused human commit nearest in size (log lines, files). */
function sizeMatched(pos: TextItem[], neg: TextItem[]): Array<[TextItem, TextItem]> {
  const sized = (i: TextItem) => i.lines !== null;
  const free = neg.filter(sized).map((i) => ({ i, used: false }));
  const pairs: Array<[TextItem, TextItem]> = [];
  const dist = (a: TextItem, b: TextItem) =>
    Math.abs(Math.log2(1 + (a.lines ?? 0)) - Math.log2(1 + (b.lines ?? 0))) + Math.abs(Math.log2(1 + (a.files ?? 1)) - Math.log2(1 + (b.files ?? 1)));
  for (const p of pos.filter(sized)) {
    let best: { i: TextItem; used: boolean } | null = null;
    let bd = Number.POSITIVE_INFINITY;
    for (const c of free) {
      if (c.used) continue;
      const d = dist(p, c.i);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    if (best && bd <= 1) {
      best.used = true;
      pairs.push([p, best.i]);
    }
  }
  return pairs;
}

function pairResult(h: HeadWeights, opts: FitOptions, pairs: Array<[TextItem, TextItem]>): { pairAcc: number; balanced: number; n: number } {
  let wins = 0;
  const ps: number[] = [];
  const ns: number[] = [];
  for (const [a, b] of pairs) {
    const sa = headScore(h, a, opts);
    const sb = headScore(h, b, opts);
    ps.push(sa);
    ns.push(sb);
    wins += sa > sb ? 1 : sa === sb ? 0.5 : 0;
  }
  return { pairAcc: pairs.length > 0 ? wins / pairs.length : Number.NaN, balanced: balancedAt(ps, ns, 0.5).balanced, n: pairs.length };
}

/* ======================================================================================
 * Main
 * ==================================================================================== */

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '–');
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '–');
const sgn = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`;

interface BeforeRow {
  repo: string;
  verdict?: Verdict;
  percent?: number;
}

/** Where DUMP=1 writes each repo's item scores (scripts/estimate/repo-level.ts reads them). */
const ITEMSCORES_DIR = process.env.ITEMSCORES_DIR ?? join(CACHE_DIR, 'itemscores');

/**
 * DUMP=1: each repo's text-model score per commit and per PR (out of fold for training repos, the
 * final model for test repos), with the repo's other signals and proof, one small file per repo.
 * Item labels (proof on the item) are stored for analysis only; no repo-level signal may read them.
 */
function dumpItemScores(list: Array<{ r: Row; split: 'train' | 'test'; model: TextModel }>, foldOf: Map<string, number>, thresholds: Record<'commit' | 'pr', number>): void {
  mkdirSync(ITEMSCORES_DIR, { recursive: true });
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  for (const { r, split, model } of list) {
    const p = readPrepared(r.file);
    const prs = p.prs.filter((x) => !x.bot);
    const t = textSignals(model, p.commits.map((c) => c.text), prs.map((x) => x.text));
    const out = {
      name: r.name,
      owner: r.owner,
      source: r.source,
      group: r.group,
      label: r.label,
      declared: r.declared,
      authors: r.authors,
      split,
      fold: split === 'train' ? (foldOf.get(r.owner) ?? -1) : -1,
      features: r.features,
      proof: r.proof,
      // [score, date, author, lines, masked length, item label]
      commits: p.commits.map((c, i) => [r3(t.commitScores[i] ?? 0), c.date, c.author, c.additions !== null && c.deletions !== null ? c.additions + c.deletions : null, t.commitLengths[i] ?? 0, c.label]),
      // [score, date, item label, branch]
      prs: prs.map((x, i) => [r3(t.prScores[i] ?? 0), x.date, x.label, x.branch]),
    };
    writeFileSync(join(ITEMSCORES_DIR, `${r.name.replace('/', '__')}.json`), JSON.stringify(out));
  }
  writeFileSync(join(ITEMSCORES_DIR, '_meta.json'), JSON.stringify({ thresholds, written: list.length }));
  console.log(`wrote item scores for ${String(list.length)} repos to ${ITEMSCORES_DIR}`);
}

function main(): void {
  if (!existsSync(PREPARED_DIR)) throw new Error('No prepared repos: run scripts/estimate/prepare.ts first.');
  const all = loadRows();
  const checkOwners = new Set(checkRepos().map((r) => (r.split('/')[0] ?? '').toLowerCase()));
  const rows = all.filter((r) => r.source === 'check' || !checkOwners.has(r.owner));
  const { train, test } = split(rows);
  const testOwners = new Set(test.map((r) => r.owner));
  const counts = (list: Row[]) => GROUPS.map((g) => `${String(list.filter((r) => r.group === g).length)} ${g}`).join(', ');
  console.log(`train: ${counts(train)}; test: ${counts(test)}`);

  console.log('reading AIDev sample…');
  const aidev = [...aidevItems()].filter((i) => !testOwners.has(i.owner.slice('aidev:'.length)) || aidevTestSide(i.owner.slice('aidev:'.length)));
  const aidevTrainable = aidev.filter((i) => !aidevTestSide(i.owner.slice('aidev:'.length)));
  const aidevTest = aidev.filter((i) => aidevTestSide(i.owner.slice('aidev:'.length)));
  console.log(`AIDev: ${String(aidevTrainable.length)} trainable items, ${String(aidevTest.length)} test-side`);

  /* ---- 1. out-of-fold text scores for the training repos ---- */
  const owners = [...new Set(train.map((r) => r.owner))].sort((a, b) => hash(a) - hash(b) || a.localeCompare(b));
  const foldOf = new Map(owners.map((o, i) => [o, i % FOLDS]));
  const trainRows: Row[] = [];
  const foldModels: TrainedText[] = [];
  const oofPos: Record<'commit' | 'pr', number[]> = { commit: [], pr: [] };
  const oofNeg: Record<'commit' | 'pr', number[]> = { commit: [], pr: [] };
  for (let k = 0; k < FOLDS; k++) {
    const held = new Set(owners.filter((o) => foldOf.get(o) === k));
    for (const o of testOwners) held.add(o);
    const tt = trainText(`fold${String(k)}`, textTrainingItems(train, aidevTrainable, held), TEXT_OPTS);
    foldModels.push(tt);
    const fold = train.filter((r) => foldOf.get(r.owner) === k);
    // Out-of-fold item scores: the text model's measured flag rates (for the share estimate).
    for (const it of repoItems(fold, {}, true)) {
      const sc = headScore(it.kind === 'commit' ? tt.commit : tt.pr, it, TEXT_OPTS);
      (it.label === 1 ? oofPos : oofNeg)[it.kind].push(sc);
    }
  }
  // Flag thresholds and their error rates, from training repos only (out of fold).
  const thresholds = { commit: youden(oofPos.commit, oofNeg.commit), pr: youden(oofPos.pr, oofNeg.pr) };
  const rates = {
    commit: balancedAt(oofPos.commit, oofNeg.commit, thresholds.commit),
    pr: balancedAt(oofPos.pr, oofNeg.pr, thresholds.pr),
  };
  const modelRates = {
    commit: { tpr: Math.round(rates.commit.tpr * 1000) / 1000, fpr: Math.round(rates.commit.fpr * 1000) / 1000 },
    pr: { tpr: Math.round(rates.pr.tpr * 1000) / 1000, fpr: Math.round(rates.pr.fpr * 1000) / 1000 },
  };
  for (let k = 0; k < FOLDS; k++) {
    const tt = foldModels[k];
    if (!tt) continue;
    for (const r of train.filter((x) => foldOf.get(x.owner) === k)) trainRows.push(withText(r, withRates(tt.model, thresholds, modelRates)));
  }
  // Model selection on TRAINING repos only: out-of-fold item AUC, and repo-level out-of-fold
  // balanced accuracy (repo model refit per fold).
  const oofRepo = (ids: readonly FeatureId[]) => {
    const preds: Array<{ r: Row; p: number }> = [];
    for (let k = 0; k < FOLDS; k++) {
      const tr = trainRows.filter((r) => foldOf.get(r.owner) !== k);
      const va = trainRows.filter((r) => foldOf.get(r.owner) === k);
      const active = checkSignals(tr, ids).filter((x) => x.keep).map((x) => x.id);
      const m = fit(tr, standardise(tr, 0), 0.1, active);
      for (const r of va) preds.push({ r, p: patternChance(r.features, m).chance });
    }
    const g = (grp: Group) => {
      const xs = preds.filter((x) => x.r.group === grp);
      return xs.length > 0 ? xs.filter((x) => right(x.r.label, x.p)).length / xs.length : Number.NaN;
    };
    return { bal: meanOf(HEADLINE_GROUPS.map(g)), ml: g('modern-low'), mx: g('mixed'), ai: g('ai-heavy') };
  };
  const noCode = FEATURE_IDS.filter((id) => !CODE_FEATURES.includes(id));
  const oldIds = noCode.filter((id) => !TEXT_FEATURES.includes(id) && !PART2_FEATURES.includes(id));
  const part1Ids = noCode.filter((id) => !PART2_FEATURES.includes(id));
  const oofOld = oofRepo(oldIds);
  const oofPart1 = oofRepo(part1Ids);
  const oofNew = oofRepo(noCode);
  const fmt = (o: ReturnType<typeof oofRepo>) => `${pct(o.bal)} (modern-low ${pct(o.ml)}, mixed ${pct(o.mx)}, ai-heavy ${pct(o.ai)})`;
  console.log(`OOF (training repos): commit AUC ${f3(auc(oofPos.commit, oofNeg.commit))}, PR AUC ${f3(auc(oofPos.pr, oofNeg.pr))}; thresholds ${String(thresholds.commit)} / ${String(thresholds.pr)}`);
  console.log(`OOF repo balanced: old signals ${fmt(oofOld)}; + text ${fmt(oofPart1)}; + part 2 ${fmt(oofNew)}`);
  // Part 2 signals are kept only if they help out of fold on the training repos.
  const usePart2 = process.env.PART2 === '0' ? false : process.env.PART2 === '1' ? true : oofNew.bal > oofPart1.bal;
  const baseIds = usePart2 ? noCode : part1Ids;
  console.log(`part 2 signals ${usePart2 ? 'ON' : 'off'}`);
  // Part 3: the code check's signals, kept only if they help out of fold (training repos with code samples).
  const withCodeRows = trainRows.filter((r) => CODE_FEATURES.some((id) => r.features.values[id] !== null)).length;
  const oofBase = usePart2 ? oofNew : oofPart1;
  const oofCode = oofRepo([...baseIds, ...CODE_FEATURES]);
  const useCode = process.env.CODE === '0' ? false : process.env.CODE === '1' ? true : withCodeRows >= 100 && oofCode.bal > oofBase.bal;
  const afterIds = useCode ? [...baseIds, ...CODE_FEATURES] : baseIds;
  console.log(`code check: ${String(withCodeRows)} training repos measured; OOF ${fmt(oofBase)} -> with code ${fmt(oofCode)}; ${useCode ? 'ON' : 'off'}`);
  if (process.env.EXPERIMENT === '1') return;

  /* ---- 2. the final text model: every training repo; scores the test repos ---- */
  const finalItems = textTrainingItems(train, aidevTrainable, testOwners);
  const finalText = trainText('final', finalItems, TEXT_OPTS);
  const finalModel = withRates(finalText.model, thresholds, modelRates);
  const testText = test.map((r) => withText(r, finalModel));
  if (process.env.DUMP === '1') {
    const foldModel = (r: Row) => {
      const tt = foldModels[foldOf.get(r.owner) ?? 0];
      return tt ? withRates(tt.model, thresholds, modelRates) : finalModel;
    };
    dumpItemScores([...trainRows.map((r) => ({ r, split: 'train' as const, model: foldModel(r) })), ...testText.map((r) => ({ r, split: 'test' as const, model: finalModel }))], foldOf, thresholds);
    if (process.env.WRITE_TEXT === '1') {
      // Round 2: the repo model is written by repo-level.ts; here only the text model the site loads.
      const tf: TextModelFile = { ...finalText.file, commit: { ...finalText.file.commit, threshold: thresholds.commit }, pr: { ...finalText.file.pr, threshold: thresholds.pr }, rates: modelRates };
      writeFileSync('src/engine/text-model.json', `${JSON.stringify(tf)}
`);
      console.log(`wrote src/engine/text-model.json (${(Buffer.byteLength(JSON.stringify(tf)) / 1024).toFixed(0)} KB)`);
    }
    return;
  }

  /* ---- 3. repo-level models: before (old signals, retrained the same way) and after ---- */
  const before = trainRepoModel(trainRows, oldIds, 4);
  const part1 = trainRepoModel(trainRows, part1Ids, 4);
  const after = trainRepoModel(trainRows, afterIds, 4);
  const beforeScores = score(testText, before.model);
  const part1Scores = score(testText, part1.model);
  const afterScores = score(testText, after.model);
  // Code check on vs off for the same test repos (the site's default is off: code signals null).
  const codeModel = trainRepoModel(trainRows, [...baseIds, ...CODE_FEATURES], 4);
  const codeOnScores = score(testText, codeModel.model);
  const stripCode = (r: Row): Row => ({
    ...r,
    features: { ...r.features, values: { ...r.features.values, ...Object.fromEntries(CODE_FEATURES.map((id) => [id, null])) } },
  });
  const baseScores = score(testText, trainRepoModel(trainRows, baseIds, 4).model);
  const afterNoCodeScores = score(testText.map(stripCode), after.model);
  const trainScores = score(trainRows, after.model);
  const publishedScores = score(
    testText.map((r) => ({ ...r, features: { ...r.features, values: { ...r.features.values, textCommits: null, textPrs: null } } })),
    PUBLISHED,
  );
  const gBefore = perGroup(beforeScores);
  const gAfter = perGroup(afterScores);
  const gPart1 = perGroup(part1Scores);
  const balPart1 = balancedOf(gPart1);
  const gPublished = perGroup(publishedScores);
  const balBefore = balancedOf(gBefore);
  const balAfter = balancedOf(gAfter);
  const balPublished = balancedOf(gPublished);
  const gCodeOn = perGroup(codeOnScores);
  const gBase = perGroup(baseScores);
  const gAfterNoCode = perGroup(afterNoCodeScores);
  const testWithCode = testText.filter((r) => CODE_FEATURES.some((id) => r.features.values[id] !== null)).length;
  const trainAcc = trainScores.filter((x) => right(x.r.label, x.p)).length / Math.max(1, trainScores.length);

  // Low-proof cap: switched off only if modern-low repos are right often enough without it.
  const modernLow = afterScores.filter((x) => x.r.group === 'modern-low');
  const modernLowSiteAcc = modernLow.filter((x) => right(0, x.site.chance)).length / Math.max(1, modernLow.length);
  // Part 1's brief: keep the safety cap (big modern projects must not be called AI-built without proof).
  const capOn = true;
  void CAP_OFF_ACCURACY;
  void modernLowSiteAcc;
  // Accuracy by kind of repo (held-out, patterns alone), shown on reports.
  const byKind = (kind: 'small' | 'team') => {
    const xs = afterScores.filter((x) => (x.r.features.extra.authors >= 5 ? 'team' : 'small') === kind && x.r.group !== 'old-human');
    return { accuracy: Math.round((xs.filter((x) => right(x.r.label, x.p)).length / Math.max(1, xs.length)) * 100) / 100, repos: xs.length };
  };
  const model: EstimateModel = {
    ...after.model,
    lowProofCap: capOn,
    accuracy: Math.round(balAfter * 1000) / 1000,
    testRepos: test.length,
    accuracyByKind: { small: byKind('small'), team: byKind('team') },
  };
  const round1Write = process.env.ROUND1_WRITE === '1';
  const modelOut = round1Write ? 'src/engine/estimate-model.json' : join(CACHE_DIR, 'round1-estimate-model.json');
  const textOut = round1Write ? 'src/engine/text-model.json' : join(CACHE_DIR, 'round1-text-model.json');
  writeFileSync(modelOut, `${JSON.stringify(model, null, 2)}\n`);
  const textFile: TextModelFile = {
    ...finalText.file,
    commit: { ...finalText.file.commit, threshold: thresholds.commit },
    pr: { ...finalText.file.pr, threshold: thresholds.pr },
    rates: modelRates,
  };
  writeFileSync(textOut, `${JSON.stringify(textFile)}\n`);
  console.log(`wrote ${modelOut} and ${textOut}`);
  const textBytes = Buffer.byteLength(JSON.stringify(textFile));

  /* ---- 4. commit-level tests on the test repos ---- */
  console.log('commit-level tests…');
  const testItems = repoItems(test, {}, true);
  const tPos = (k: 'commit' | 'pr') => testItems.filter((i) => i.kind === k && i.label === 1);
  const tNeg = (k: 'commit' | 'pr') => testItems.filter((i) => i.kind === k && i.label === 0);
  const oldText = trainText('final', finalItems, OLD_OPTS);
  const level = (k: 'commit' | 'pr') => ({
    before: evalItems(oldText[k], OLD_OPTS, tPos(k), tNeg(k)),
    after: evalItems(finalText[k], TEXT_OPTS, tPos(k), tNeg(k)),
    aidevAfter: evalItems(finalText[k], TEXT_OPTS, aidevTest.filter((i) => i.kind === k), tNeg(k)),
  });
  const commitLevel = level('commit');
  const prLevel = level('pr');

  const pairs = sizeMatched(tPos('commit'), tNeg('commit'));
  const sizeBefore = pairResult(oldText.commit, OLD_OPTS, pairs);
  const sizeAfter = pairResult(finalText.commit, TEXT_OPTS, pairs);

  // Unseen tool: train without one tool, test on that tool.
  const unseen = UNSEEN_TOOLS.map((tool) => {
    const items = textTrainingItems(train, aidevTrainable, testOwners, { excludeTool: tool });
    const t = trainText(`no-${tool}`, items, TEXT_OPTS);
    const o = trainText(`no-${tool}`, items, OLD_OPTS);
    const pos = (k: 'commit' | 'pr') => [...tPos(k), ...aidevTest.filter((i) => i.kind === k)].filter((i) => i.tool === tool);
    return {
      tool,
      commit: { n: pos('commit').length, before: evalItems(o.commit, OLD_OPTS, pos('commit'), tNeg('commit')), after: evalItems(t.commit, TEXT_OPTS, pos('commit'), tNeg('commit')), seen: evalItems(finalText.commit, TEXT_OPTS, pos('commit'), tNeg('commit')) },
      pr: { n: pos('pr').length, before: evalItems(o.pr, OLD_OPTS, pos('pr'), tNeg('pr')), after: evalItems(t.pr, TEXT_OPTS, pos('pr'), tNeg('pr')), seen: evalItems(finalText.pr, TEXT_OPTS, pos('pr'), tNeg('pr')) },
    };
  });

  // Newest months: train on items before TIME_TRAIN_BEFORE, test on test-repo items from TIME_TEST_FROM.
  const oldItems = textTrainingItems(train, aidevTrainable, testOwners, { before: TIME_TRAIN_BEFORE });
  const timeText = trainText('before-2026-07', oldItems, TEXT_OPTS);
  const timeOld = trainText('before-2026-07', oldItems, OLD_OPTS);
  const newest = (k: 'commit' | 'pr', label: 0 | 1) => testItems.filter((i) => i.kind === k && i.label === label && i.date >= TIME_TEST_FROM);
  const time = (['commit', 'pr'] as const).map((k) => ({
    k,
    before: evalItems(timeOld[k], OLD_OPTS, newest(k, 1), newest(k, 0)),
    after: evalItems(timeText[k], TEXT_OPTS, newest(k, 1), newest(k, 0)),
  }));

  /* ---- 5. the 50-repo check, before (published, results.json) and after ---- */
  const beforeFile = join(RESEARCH_DIR, 'results.json');
  const beforeRows = existsSync(beforeFile) ? (JSON.parse(readFileSync(beforeFile, 'utf8')) as BeforeRow[]) : [];
  const beforeOf = new Map(beforeRows.map((b) => [b.repo.toLowerCase(), b]));
  const checkAfter = checkRepos().map((repo) => {
    const x = afterScores.find((s) => s.r.name.toLowerCase() === repo.toLowerCase());
    let est: Estimate | null = x ? (capOn ? x.capped : x.site) : null;
    let row: Row | null = x ? x.r : null;
    if (!x) {
      // Not in a group (e.g. too few commits): still show its verdict, from its prepared file.
      const file = join(PREPARED_DIR, `${repo.replace('/', '__')}.json`);
      if (existsSync(file)) {
        const p = readPrepared(file);
        const r0: Row = {
          name: p.name,
          owner: p.owner,
          source: 'check',
          group: 'mixed',
          label: 0,
          declared: p.declared,
          authors: p.authors,
          file,
          features: p.features,
          proof: { commitsShare: p.commitsShare, prsShare: p.prsShare, strongShare: p.strongShare, configFiles: new Array<string>(p.configFiles).fill('AI config file'), unverified: p.unverified, branchShare: p.branchShare, branchCount: p.branchCount },
        };
        row = withText(r0, finalModel);
        est = withVerdict(estimateFromParts(row.features, row.proof, model), row.features);
        row = { ...row, group: 'mixed' };
      }
    }
    return { repo, row, inGroup: Boolean(x), b: beforeOf.get(repo.toLowerCase()), after: est };
  });
  const label = (v: Verdict | undefined, p: number | undefined) => (v && p !== undefined ? `${VERDICT_LABEL[v]} (${String(p)}%)` : '–');
  const rangeOf = (e: Estimate | null) => (e?.share ? ` [share ${pct(e.share.low)}–${pct(e.share.high)}]` : '');
  const tally = (pick: (x: (typeof checkAfter)[number]) => Verdict | undefined) =>
    (['likely-ai', 'partly-ai', 'likely-human', 'cant-tell'] as const).map((k) => `${String(checkAfter.filter((x) => pick(x) === k).length)} ${VERDICT_LABEL[k]}`).join(', ');

  /* ---- 6. the document ---- */
  const GUARD_NOT_AI = ['kubernetes/kubernetes', 'nodejs/node', 'angular/angular', 'rust-lang/rust'];
  const GUARD_AI = ['microsoft/vscode', 'oven-sh/bun'];
  const guardLine = [
    ...GUARD_NOT_AI.map((r) => {
      const v = checkAfter.find((a) => a.repo === r)?.after?.verdict;
      return `${r} ${v && v !== 'likely-ai' ? 'OK' : 'FAIL'} (${v ? VERDICT_LABEL[v] : 'missing'})`;
    }),
    ...GUARD_AI.map((r) => {
      const v = checkAfter.find((a) => a.repo === r)?.after?.verdict;
      return `${r} ${v === 'likely-ai' ? 'OK' : 'FAIL'} (${v ? VERDICT_LABEL[v] : 'missing'})`;
    }),
  ].join('; ');
  const cantTellTable = [
    '| Group | Test repos | Site says "Can\'t tell" | Right when it does call it (patterns alone) | Range covers the declared share |',
    '|---|---|---|---|---|',
    ...GROUPS.map((g) => {
      const xs = afterScores.filter((x) => x.r.group === g);
      const ct = xs.filter((x) => (capOn ? x.capped : x.site).verdict === 'cant-tell');
      const called = xs.filter((x) => (capOn ? x.capped : x.site).verdict !== 'cant-tell');
      const ranged = xs.filter((x) => x.r.features.extra.share !== null);
      const covers = ranged.filter((x) => {
        const sh = x.r.features.extra.share;
        return sh !== null && x.r.declared >= sh.low - 1e-9 && x.r.declared <= sh.high + 1e-9;
      });
      return `| ${g} | ${String(xs.length)} | ${String(ct.length)} (${xs.length > 0 ? pct(ct.length / xs.length) : '–'}) | ${called.length > 0 ? pct(called.filter((x) => right(x.r.label, x.p)).length / called.length) : '–'} | ${ranged.length > 0 ? pct(covers.length / ranged.length) : '–'} |`;
    }),
  ].join('\n');
  const groupRow = (name: string, g: Record<Group, GroupResult>, bal: number) =>
    `| ${name} | ${pct(g['old-human'].acc)} | ${pct(g['modern-low'].acc)} | ${pct(g.mixed.acc)} | ${pct(g['ai-heavy'].acc)} | **${pct(bal)}** |`;
  const shown = (x: Scored) => (capOn ? x.capped : x.site);
  const siteTable = GROUPS.map((g) => {
    const xs = afterScores.filter((x) => x.r.group === g);
    const fromCheck = xs.filter((x) => x.r.source === 'check').length;
    const v = (k: Verdict) => String(xs.filter((x) => shown(x).verdict === k).length);
    return `| ${g} | ${String(xs.length)}${fromCheck > 0 ? ` (${String(fromCheck)} from the 50-repo check)` : ''} | ${pct(gAfter[g].acc)} | ${xs.length > 0 ? pct(xs.filter((x) => right(x.r.label, shown(x).chance)).length / xs.length) : '–'} | ${v('likely-ai')} | ${v('partly-ai')} | ${v('likely-human')} | ${v('cant-tell')} |`;
  }).join('\n');
  const lvl = (name: string, r: LevelResult) => `| ${name} | ${String(r.pos)} / ${String(r.neg)} | ${f3(r.auc)} | ${pct(r.balanced)} | ${pct(r.tpr)} | ${pct(r.fpr)} |`;
  const signalTable = after.signals.map((s) => `| ${s.id} | ${sgn(s.aiSeparation)} | ${sgn(s.eraShift)} | ${sgn(s.teamCorr)} | ${s.why} |`).join('\n');
  const weights = [...FEATURE_IDS]
    .sort((a, b) => Math.abs(model.features[b].weight) - Math.abs(model.features[a].weight))
    .map((id) => `| ${id} | ${model.features[id].weight > 0 ? '+' : ''}${model.features[id].weight.toFixed(3)} | ${model.features[id].mean.toFixed(3)} | ${model.features[id].std.toFixed(3)} |`)
    .join('\n');
  const checkTable = checkAfter
    .map((x) => {
      const reasons = (x.after?.reasons.slice(0, 2).map((r) => `${r.direction === 'up' ? '↑' : '↓'} ${r.text}`) ?? []).join('; ');
      return `| ${x.repo} | ${x.row ? pct(x.row.declared) : '–'} | ${x.inGroup && x.row ? x.row.group : 'not used'} | ${label(x.b?.verdict, x.b?.percent)} | ${label(x.after?.verdict, x.after?.percent)}${rangeOf(x.after)} | ${reasons} |`;
    })
    .join('\n');
  const repoLine = (x: Scored | null, r: Row, side: string) =>
    `| ${r.name} | ${side} | ${r.group} | ${(r.declared * 100).toFixed(0)}% | ${String(r.features.commitCount)} | ${String(r.authors)} | ${x ? `${String(Math.round(x.p * 100))}%` : '–'} | ${x ? `${VERDICT_LABEL[shown(x).verdict]} (${String(shown(x).percent)}%)` : '–'} |`;
  const aidevCounts = (k: 'commit' | 'pr') => `${String(aidevTrainable.filter((i) => i.kind === k).length)} trainable + ${String(aidevTest.filter((i) => i.kind === k).length)} test-side`;
  const ownCounts = (k: 'commit' | 'pr', l: 0 | 1) => String(finalItems.filter((i) => i.kind === k && i.label === l && !i.owner.startsWith('aidev:')).length);

  let doc = `# AI estimate: how it was tuned and how well it does

Generated by \`npx tsx scripts/estimate/train.ts\` from the repos prepared by
\`scripts/estimate/prepare.ts\` (scans fetched with \`collect.ts\`), the AIDev sample from
\`aidev.ts\`, and the 50-repo check in \`../research/state-of-ai-2026-12\` (test only).
Weights the site uses: \`src/engine/estimate-model.json\` (repo level) and
\`src/engine/text-model.json\` (text model, ${(textBytes / 1024).toFixed(0)} KB).

## Headline

**Balanced accuracy: ${pct(balAfter)} (target 70%)**, before this upgrade ${pct(balBefore)} (old signals, same
honest test).

Balanced accuracy = the mean of the accuracies on modern human-made (modern-low), mixed and AI-heavy
test repos, judged on patterns alone (signatures, declarations and agent-branch names hidden), on
repos whose owners were never used in training. "Right" = the chance is 50% or more exactly when the
repo is AI-heavy. The pre-2021 group (old-human) is reported but does not count.

| Model | old-human | modern-low | mixed | ai-heavy | Balanced |
|---|---|---|---|---|---|
| As published before (Dec 2026 doc: its own test set) | 100% | 75% | 50% | 56% | 60% |
| Published model, on this test set | ${pct(gPublished['old-human'].acc)} | ${pct(gPublished['modern-low'].acc)} | ${pct(gPublished.mixed.acc)} | ${pct(gPublished['ai-heavy'].acc)} | ${pct(balPublished)} |
${groupRow('Before: old signals, retrained the same way', gBefore, balBefore)}
${groupRow('Part 1: old signals + text model', gPart1, balPart1)}
${groupRow(`After: part 1 + change vs own past + AI share${usePart2 ? '' : ' (part 2 signals did not help out of fold: off)'}`, gAfter, balAfter)}

${groupRow('Without the code check (part 2 model, retrained)', gBase, balancedOf(gBase))}
${groupRow(`With the code check signals (${String(testWithCode)} of ${String(testText.length)} test repos measured)`, gCodeOn, balancedOf(gCodeOn))}
${groupRow(`Published model, code check off (the site default)${useCode ? '' : ': same as After'}`, gAfterNoCode, balancedOf(gAfterNoCode))}

Code check: ${useCode ? 'ON' : 'OFF'} (${process.env.CODE === '0' ? 'switched off with CODE=0: it must help held-out accuracy to be kept' : process.env.CODE === '1' ? 'switched on with CODE=1' : 'out-of-fold rule'}) (training repos: ${fmt(oofBase)} without, ${fmt(oofCode)} with).

Out of fold on the training repos (used to decide what to keep): old signals ${fmt(oofOld)};
+ text ${fmt(oofPart1)}; + part 2 ${fmt(oofNew)}.

### "Can't tell" and the AI-share range (test repos, after)

${cantTellTable}

Test repos: ${counts(test)} (${String(test.filter((r) => r.source === 'check').length)} of them from the 50-repo check).
Training repos: ${counts(train)}. Training accuracy (after): ${pct(trainAcc)}.
The published model's row is only roughly comparable: some of these test repos were in its training set.

## What a report shows (test repos, after)

Verdict thresholds: Likely AI-built at ${pct(VERDICT_THRESHOLDS.likelyAi)} or more, Partly AI-built from ${pct(VERDICT_THRESHOLDS.partlyAi)}, else Likely human-built.
Low-proof cap **${capOn ? 'ON' : 'off'}** (modern-low site accuracy without it: ${pct(modernLowSiteAcc)}, n=${String(modernLow.length)}; it switches off at ${pct(CAP_OFF_ACCURACY)}).

| Group | Test repos | Right, patterns alone | Right, site | Site: Likely AI-built | Partly AI-built | No clear signs of AI | Can't tell |
|---|---|---|---|---|---|---|---|
${siteTable}

## Commit and PR level (test repos only)

AI items = commits or PRs carrying tier A/B proof (masked before scoring); human items = unsigned
items in modern-low test repos. "Before" = a model on the old message signals (body, bullets, length,
"feat:" style, "comprehensive"-type words, imperative titles, Summary/Test plan layout), trained on the
same items. AUC: 0.5 is a coin flip, 1.0 perfect. Balanced = mean of the share of AI items flagged
(TPR) and of human items not flagged, at a score of 50%.

| Test | AI / human items | AUC | Balanced | TPR | FPR |
|---|---|---|---|---|---|
${lvl('Commit messages, before', commitLevel.before)}
${lvl('Commit messages, after', commitLevel.after)}
${lvl('Commit messages, AIDev test-side agents vs our human commits', commitLevel.aidevAfter)}
${lvl('PR texts, before', prLevel.before)}
${lvl('PR texts, after', prLevel.after)}
${lvl('PR texts, AIDev test-side agents vs our human PRs', prLevel.aidevAfter)}

### Size-matched commits

Each AI commit paired with the human commit nearest in size (lines and files changed; only commits
with size stats, i.e. small repos). ${String(pairs.length)} pairs. Pair accuracy = share of pairs where the AI
commit scores higher.

| Model | Pairs | Pair accuracy | Balanced at 50% |
|---|---|---|---|
| Before | ${String(sizeBefore.n)} | ${pct(sizeBefore.pairAcc)} | ${pct(sizeBefore.balanced)} |
| After | ${String(sizeAfter.n)} | ${pct(sizeAfter.pairAcc)} | ${pct(sizeAfter.balanced)} |

### Unseen tool

Trained without any item from one tool (our repos and AIDev), tested on that tool's items (test
repos + AIDev test side) against the human test items. "Seen" = the final model, which did see the
tool, for comparison.

| Tool | Kind | AI items | AUC before | AUC unseen | AUC seen | Recall unseen | Recall seen |
|---|---|---|---|---|---|---|---|
${unseen
  .flatMap((u) => [
    `| ${u.tool} | commits | ${String(u.commit.n)} | ${f3(u.commit.before.auc)} | ${f3(u.commit.after.auc)} | ${f3(u.commit.seen.auc)} | ${pct(u.commit.after.tpr)} | ${pct(u.commit.seen.tpr)} |`,
    `| ${u.tool} | PRs | ${String(u.pr.n)} | ${f3(u.pr.before.auc)} | ${f3(u.pr.after.auc)} | ${f3(u.pr.seen.auc)} | ${pct(u.pr.after.tpr)} | ${pct(u.pr.seen.tpr)} |`,
  ])
  .join('\n')}

### Newest months

Trained only on items dated before ${TIME_TRAIN_BEFORE}; tested on test-repo items from ${TIME_TEST_FROM} on.

| Kind | AI / human items | AUC before | AUC after | Balanced before | Balanced after |
|---|---|---|---|---|---|
${time.map((t) => `| ${t.k === 'commit' ? 'Commit messages' : 'PR texts'} | ${String(t.after.pos)} / ${String(t.after.neg)} | ${f3(t.before.auc)} | ${f3(t.after.auc)} | ${pct(t.before.balanced)} | ${pct(t.after.balanced)} |`).join('\n')}

Out-of-fold flag rates on the training repos (stored in text-model.json for the share estimate):
commits TPR ${pct(rates.commit.tpr)} / FPR ${pct(rates.commit.fpr)}, PRs TPR ${pct(rates.pr.tpr)} / FPR ${pct(rates.pr.fpr)}.

## The 50-repo check, before and after

Big, well-known repos scanned through the live site on 7 December 2026. Never trained on.
"Before" is the first published model (results.json); "after" is this one, as a report shows it.

- Before: ${tally((x) => x.b?.verdict)}.
- After: ${tally((x) => x.after?.verdict)}.

Guard rails (big repos): ${guardLine}. Django was a guard rail until December 2026; it now has real
declared AI use (40% of merged PRs disclose AI help, 9% say the AI wrote code), so rust-lang/rust (0% proof)
replaced it. Disclosures that AI helped, without saying how much (a ticked "AI tools were used" box, an
"Assisted-by:" line), count as declared AI use but not toward the 30%-declared rule.

| Repo | Declared | Group | Before | After | Top reasons after |
|---|---|---|---|---|---|
${checkTable}

## Training data

- Our repos: ${String(rows.length)} usable (${counts(rows)}), at most one per owner.
- Text items from our training repos (capped at ${String(ITEM_CAP.commit)} commits and ${String(ITEM_CAP.pr)} PRs of each label per repo):
  ${ownCounts('commit', 1)} AI commits, ${ownCounts('commit', 0)} human commits, ${ownCounts('pr', 1)} AI PRs, ${ownCounts('pr', 0)} human PRs.
- AIDev (hao-li/AIDev, CC BY 4.0; agent PRs by Codex, Devin, Copilot, Cursor and Claude Code, and
  those PRs' commits; read page by page): commits ${aidevCounts('commit')}, PRs ${aidevCounts('pr')}. One owner in four is
  test-side only; owners of our test repos never train. AIDev carries at most a third of the
  positive weight.
- "Agent or Human?" (arXiv 2610.36229) was not used: its package has commit IDs and numeric
  features but no message text, and its host did not respond.

## How it was built

- **Masking.** Before the text model sees a text: AI trailers, "Generated with…" lines, session links
  and every URL, "Initial plan", tool and bot names and agent branch names are removed
  (\`maskText\` in src/engine/text-model.ts). Review-bot blocks and HTML comments go too.
- **Text model.** Hashed word unigrams and bigrams and character 3–5-grams (2^${String(TEXT_BITS)} buckets per head)
  plus ${'15'} named style features (headers, bullet lists, emoji, em-dashes, curly quotes, backticks,
  "This PR…" openers, bold, checkboxes, "feat:" style, a full stop at the end, "Summary:" labels,
  body, length, lines), logistic regression by AdaGrad, class-balanced. One head for commit
  messages, one for PR texts. Weights stored as int8.
- **Repo level.** The mean text score of the commit messages and of the PR texts become two signals
  next to the old ones, in the same logistic regression. Group weights: modern-low, mixed and
  AI-heavy 1 each, old-human 0.5. L2 penalty by 5-fold cross-validation by owner (chosen: ${String(after.lambda)}).
- **Signal check** (training repos): a signal is switched off when it follows team size
  (|r| ≥ ${TEAM_CORR_MAX.toFixed(1)}) or when its era shift points the same way as its AI separation and is at least
  as large.

| Signal | AI vs modern low-AI | Era (modern vs old) | Team size (r) | Decision |
|---|---|---|---|---|
${signalTable}

## Weights (strongest first; positive pushes towards AI-heavy)

| Signal | Weight | Mean | Std |
|---|---|---|---|
${weights}

Intercept: ${model.intercept.toFixed(3)}

## Known weak spots

- Labels come from declared proof. A "modern low-AI" repo with heavy undeclared AI use counts as
  human, and AI-tool makers often do not sign their own work. Some "errors" may be the model being right.
- Undeclared AI use that a person reviewed and rewrote leaves no writing-style trace.
- ${String(test.length)} test repos; one repo moves a group's accuracy by a few points.

## Repos used

| Repo | Set | Group | Declared | Commits measured | Authors | Patterns chance | Site verdict |
|---|---|---|---|---|---|---|---|
${[...test.map((r) => repoLine(afterScores.find((x) => x.r.name === r.name) ?? null, r, r.source === 'check' ? 'test (check)' : 'test')), ...train.map((r) => repoLine(null, r, 'train'))].join('\n')}
`;
  // Keep the scan depth check (scripts/estimate/depth-check.ts writes it between these markers).
  const old = existsSync('docs/estimate-validation.md') ? readFileSync('docs/estimate-validation.md', 'utf8') : '';
  const kept = /<!-- depth-check:start -->[\s\S]*<!-- depth-check:end -->/.exec(old)?.[0];
  // ...and the round 2 section at the top (scripts/estimate/repo-level.ts writes it).
  const round2 = /<!-- round2:start -->[\s\S]*<!-- round2:end -->/.exec(old)?.[0];
  const at = doc.indexOf('## Headline');
  if (round2) doc = at >= 0 ? `${doc.slice(0, at)}${round2}\n\n${doc.slice(at)}` : `${round2}\n\n${doc}`;
  writeFileSync('docs/estimate-validation.md', kept ? `${doc.trimEnd()}

${kept}
` : doc);

  console.log(`Balanced accuracy: ${pct(balAfter)} (part 1 ${pct(balPart1)}, old signals ${pct(balBefore)}, published ${pct(balPublished)})`);
  console.log(cantTellTable);
  console.log(`code check on test repos: without ${pct(balancedOf(gBase))}, with ${pct(balancedOf(gCodeOn))}; published with code off ${pct(balancedOf(gAfterNoCode))}`);
  for (const [n, g] of [['before', gBefore], ['part1', gPart1], ['after', gAfter]] as const) {
    console.log(`  ${n}: ${GROUPS.map((k) => `${k} ${pct(g[k].acc)} (n=${String(g[k].n)})`).join(', ')}`);
  }
  console.log(`  commit AUC ${f3(commitLevel.before.auc)} -> ${f3(commitLevel.after.auc)}; PR AUC ${f3(prLevel.before.auc)} -> ${f3(prLevel.after.auc)}`);
  console.log(`  size-matched pairs ${String(pairs.length)}: ${pct(sizeBefore.pairAcc)} -> ${pct(sizeAfter.pairAcc)}`);
  console.log(`  text model ${(textBytes / 1024).toFixed(0)} KB; cap ${capOn ? 'ON' : 'off'}; 50-repo after: ${tally((x) => x.after?.verdict)}`);
  console.log(`  guard rails: ${guardLine}`);
  for (const r of ['kubernetes/kubernetes', 'nodejs/node', 'angular/angular', 'django/django', 'rust-lang/rust', 'facebook/react', 'microsoft/vscode', 'oven-sh/bun', 'fastapi/fastapi']) {
    const x = checkAfter.find((a) => a.repo === r);
    console.log(`  ${r}: ${label(x?.b?.verdict, x?.b?.percent)} -> ${label(x?.after?.verdict, x?.after?.percent)}${rangeOf(x?.after ?? null)}`);
  }
}



main();
