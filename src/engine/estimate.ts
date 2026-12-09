/**
 * The AI estimate: "N% chance that 30% or more of this repo was built with AI", with a verdict
 * and the reasons that moved it most.
 *
 * Two layers, both deterministic (no clock, no randomness, no AI service):
 *  1. PATTERNS: a logistic regression over signals from the commits and pull requests
 *     (timing, bursts, sizes, message and PR style). AI signatures and declarations are removed
 *     from every message before these signals are measured, so the patterns learned to spot
 *     AI-heavy repos without seeing the proof. Timing is measured per author, so a big team
 *     committing around the clock does not look like one fast agent. Weights live in
 *     ./estimate-model.json, written by scripts/estimate/train.ts from real repos, including
 *     modern projects with little declared AI (results: docs/estimate-validation.md). Signals
 *     that mostly measured project era or team size are switched off there (weight 0).
 *  2. PROOF: what the scan found on the record. Declared AI use of 30% or more settles it
 *     ("Likely AI-built", near-certain). Smaller declared shares, AI config files, unverified
 *     agents and agent-named PR branches add fixed, hand-set amounts (EVIDENCE_WEIGHTS). They are
 *     rules, not learned, because the training labels themselves come from signatures.
 *     With almost no AI on the record, a patterns-only verdict is capped at "Partly AI-built"
 *     while the model's `lowProofCap` is on (LOW_PROOF).
 */
import model from './estimate-model.json';
import { cleanBody } from './detectors';
import { AGENT_BRANCH, findBursts } from './insights';
import { maskText, scoreText, STYLE_IDS, styleFeatures, stripSignatureLines, type TextModel, type StyleId } from './text-model';
import { changeSignals, shareEstimate, type ChangeSignals, type LightCommit, type ShareEstimate } from './change';
import { codeStyleValues } from './code-style';
import { adoptionDate } from './config-files';
import { evidenceByItem } from './counting';
import type { CommitNode, Report, ScanData } from './types';

/* ========================================================================================
 * Public shapes
 * ======================================================================================== */

/** The share of the repo the estimate is about: "30% or more was built with AI". */
export const ESTIMATE_SHARE = 0.3;

/** Verdict thresholds on the chance. */
export const VERDICT_THRESHOLDS = {
  /** chance >= likelyAi -> "Likely AI-built". */
  likelyAi: 0.7,
  /** chance >= partlyAi (and below likelyAi) -> "Partly AI-built"; below -> "No clear signs of AI". */
  partlyAi: 0.4,
} as const;

/**
 * 'likely-human' is worded "No clear signs of AI": the absence of signs is not proof a person
 * wrote it. 'cant-tell': the data cannot support a call (see CANT_TELL).
 */
export type Verdict = 'likely-ai' | 'partly-ai' | 'likely-human' | 'cant-tell';

export const VERDICT_LABEL: Readonly<Record<Verdict, string>> = {
  'likely-ai': 'Likely AI-built',
  'partly-ai': 'Partly AI-built',
  'likely-human': 'No clear signs of AI',
  'cant-tell': "Can't tell",
};

/** Why a repo is hard to judge. */
export type HardId = 'little-history' | 'born-with-ai' | 'squash' | 'templated' | 'few-prs' | 'disagree';

export interface HardReason {
  id: HardId;
  /** One plain line. */
  text: string;
}

/**
 * "Can't tell" (only when no proof settles it): too little history, or the estimated AI share's
 * range spans the 30% line widely (CANT_TELL.width or more).
 */
export const CANT_TELL = { minCommits: 30, width: 0.35 } as const;

/** Kinds of repo the measured accuracy is reported for. */
export type RepoKind = 'small' | 'team';
export const REPO_KIND_LABEL: Readonly<Record<RepoKind, string>> = {
  small: 'small projects (under 5 authors)',
  team: 'team projects (5 or more authors)',
};

export interface EstimateReason {
  /** Stable id: a feature id, or "declared", "config-files", "unverified-agents", "agent-branches". */
  id: string;
  /** Plain words, e.g. "Most commits arrived in 3 bursts". */
  text: string;
  /** Which way it moved the estimate. */
  direction: 'up' | 'down';
  /** Its push on the log-odds scale (positive = towards AI). For ordering and tests. */
  effect: number;
}

export interface Estimate {
  verdict: Verdict;
  /** Chance (0..1) that ESTIMATE_SHARE or more of the repo was built with AI. */
  chance: number;
  /** The chance as a whole percent for display, 1..99. */
  percent: number;
  /** 'declared': the proof alone settles it (declared share >= ESTIMATE_SHARE). Else 'patterns'. */
  basis: 'declared' | 'patterns';
  /** The 3-5 signals that moved the estimate most, strongest first. */
  reasons: EstimateReason[];
  /** Held-out accuracy of the pattern model (null before it is tuned) and its test size. */
  model: { version: number; accuracy: number | null; testRepos: number };
  /** Estimated share of the work written with AI, with a 10th-90th percentile range (needs the text model). */
  share: { value: number; low: number; high: number } | null;
  /** Why this repo is hard to judge, at most 3, one plain line each (empty when nothing stands out). */
  hard: HardReason[];
  /** The pattern check's measured accuracy on held-out repos of this kind, or null. */
  kindAccuracy: { kind: RepoKind; label: string; accuracy: number; repos: number } | null;
}

/* ========================================================================================
 * Signals (features)
 * ======================================================================================== */

export const FEATURE_IDS = [
  'quickSuccession',
  'burstShare',
  'commitsPerDay',
  'hourSpread',
  'bodyShare',
  'bulletBodies',
  'bodyLines',
  'subjectLength',
  'subjectUniformity',
  'conventional',
  'agentWords',
  'imperativeTitles',
  'prTemplate',
  'prBullets',
  'prBodyLength',
  'bigCommits',
  'firstCommitSize',
  'singleDrop',
  'textCommits',
  'textPrs',
  'shiftText',
  'shiftLength',
  'shiftPace',
  'adoptionShift',
  'aiShare',
  'codeComments',
  'codeLineLength',
  'codeConditionals',
  'codeBroadCatch',
  'codeIdentLength',
] as const;

/** The code check's signals (null unless the visitor switched the code check on). */
export const CODE_FEATURES: readonly FeatureId[] = ['codeComments', 'codeLineLength', 'codeConditionals', 'codeBroadCatch', 'codeIdentLength'];

/**
 * The code check is offered only when the shipped model uses its signals. December 2026: it did
 * not help on held-out repos (76% with and without), so it ships switched off (train.ts CODE=0).
 */
export function codeCheckAvailable(m: EstimateModel = MODEL): boolean {
  return CODE_FEATURES.some((id) => ((m.features[id] as FeatureWeights | undefined)?.weight ?? 0) !== 0);
}

export type FeatureId = (typeof FEATURE_IDS)[number];

/** Raw signal values (null = not measurable for this repo, e.g. no PRs or no size stats). */
export type FeatureValues = Record<FeatureId, number | null>;

export interface Features {
  values: FeatureValues;
  /** Non-merge, non-bot commits measured. */
  commitCount: number;
  /** Non-bot merged PRs measured. */
  prCount: number;
  /** Extra numbers for the reason texts. */
  extra: {
    bursts: number;
    medianPrChars: number;
    rootAdditions: number | null;
    /** Style traits most common among the texts the text model flags, in plain words. */
    textTraits: { commits: string[]; prs: string[] };
    /** Days between the oldest and newest sampled commit. */
    spanDays: number;
    /** Share of sampled commits whose title ends in "(#123)": squash-merged pull requests. */
    squashShare: number;
    /** Authors among the sampled commits. */
    authors: number;
    /** The first commit's date (root commit, else the oldest sampled), or null. */
    firstDate: string | null;
    /** When the first AI config file was added, or null. */
    adoptionDate: string | null;
    /** The estimated AI share with its range (needs the text model), or null. */
    share: ShareEstimate | null;
    /** AI tools set up from the first commits: no "before" to compare with. */
    bornWithAi: boolean;
    /** Code samples measured by the code check (0 when it did not run). */
    codeSamples: number;
  };
}

/** Lines that carry an AI signature, a declaration or a trailer are removed before measuring. */
export function withoutSignatures(text: string): string {
  return stripSignatureLines(text);
}

/* ---------- the text model's signals ---------- */

/** Style traits that can be named in a reason, in plain words. */
const TRAIT_WORDS: Partial<Record<StyleId, string>> = {
  headers: 'headed sections',
  bullets: 'bullet lists',
  backticks: 'code names in backticks',
  bold: 'bold labels',
  emDash: 'em-dashes',
  emoji: 'emoji',
  thisPrOpener: '"This PR…" openers',
  labelLines: '"Summary:"-style labels',
};

export interface TextSignals {
  /** Mean text-model score of the commit messages / PR texts (null: none, or no model). */
  commits: number | null;
  prs: number | null;
  /** Share of texts at or above the head's threshold. */
  commitsFlagged: number | null;
  prsFlagged: number | null;
  traits: { commits: string[]; prs: string[] };
  /** Every text's score, in input order (empty without a model). */
  commitScores: number[];
  prScores: number[];
  /** Masked length of each commit message. */
  commitLengths: number[];
}

function headSignals(model: TextModel, kind: 'commit' | 'pr', texts: readonly string[]) {
  const scores: number[] = [];
  const lengths: number[] = [];
  if (texts.length === 0) return { mean: null, flagged: null, traits: [] as string[], scores, lengths };
  let sum = 0;
  let flagged = 0;
  const traitCounts = new Array<number>(STYLE_IDS.length).fill(0);
  for (const t of texts) {
    const masked = maskText(t, kind);
    const p = scoreText(model, kind, t);
    scores.push(p);
    lengths.push(masked.length);
    sum += p;
    if (p >= model[kind].threshold) {
      flagged++;
      styleFeatures(masked).forEach((v, i) => {
        if (v >= 1) traitCounts[i] = (traitCounts[i] ?? 0) + 1;
      });
    }
  }
  const traits = STYLE_IDS.map((id, i) => ({ id, n: traitCounts[i] ?? 0 }))
    .filter((x) => TRAIT_WORDS[x.id] !== undefined && flagged >= 3 && x.n / flagged >= 0.4)
    .sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1))
    .slice(0, 2)
    .map((x) => TRAIT_WORDS[x.id] ?? '');
  return { mean: sum / texts.length, flagged: flagged / texts.length, traits, scores, lengths };
}

/** Text-model signals over commit messages and PR texts (title + description). Pure. */
export function textSignals(model: TextModel | null | undefined, commitTexts: readonly string[], prTexts: readonly string[]): TextSignals {
  if (!model) {
    return { commits: null, prs: null, commitsFlagged: null, prsFlagged: null, traits: { commits: [], prs: [] }, commitScores: [], prScores: [], commitLengths: [] };
  }
  const c = headSignals(model, 'commit', commitTexts);
  const p = headSignals(model, 'pr', prTexts);
  return {
    commits: c.mean,
    prs: p.mean,
    commitsFlagged: c.flagged,
    prsFlagged: p.flagged,
    traits: { commits: c.traits, prs: p.traits },
    commitScores: c.scores,
    prScores: p.scores,
    commitLengths: c.lengths,
  };
}

/** What the text-dependent signals read, per repo (from a scan, or from training's prepared files). */
export interface TextInputs {
  commits: ReadonlyArray<{ text: string; date: string; author: string; lines: number | null }>;
  /** PR texts (title + description), bot PRs left out. */
  prs: readonly string[];
  /** When the first AI config file was added (ISO), or null. */
  adoption: string | null;
  /** Date of the first commit (the root commit, else the oldest sampled one), or null. */
  firstDate: string | null;
  /** Seed for the share bootstrap (deterministic per repo). */
  seed: number;
}

export interface TextDerived {
  values: Pick<FeatureValues, 'textCommits' | 'textPrs' | 'shiftText' | 'shiftLength' | 'shiftPace' | 'adoptionShift' | 'aiShare'>;
  traits: { commits: string[]; prs: string[] };
  share: ShareEstimate | null;
  change: ChangeSignals | null;
}

/** Every signal that needs the text model: mean scores, change vs own past, the AI share. Pure. */
export function textDerived(model: TextModel | null | undefined, input: TextInputs): TextDerived {
  const t = textSignals(
    model,
    input.commits.map((c) => c.text),
    input.prs,
  );
  if (!model) {
    return {
      values: { textCommits: null, textPrs: null, shiftText: null, shiftLength: null, shiftPace: null, adoptionShift: null, aiShare: null },
      traits: t.traits,
      share: null,
      change: null,
    };
  }
  const light: LightCommit[] = input.commits.map((c, i) => ({
    date: c.date,
    author: c.author,
    length: t.commitLengths[i] ?? 0,
    score: t.commitScores[i] ?? 0,
    lines: c.lines,
  }));
  const change = changeSignals(light, input.adoption, input.firstDate);
  const share = shareEstimate(
    light.map((c) => ({ score: c.score, lines: c.lines })),
    t.prScores,
    { commit: model.commit.threshold, pr: model.pr.threshold },
    model.rates,
    input.seed,
  );
  return {
    values: {
      textCommits: t.commits,
      textPrs: t.prs,
      shiftText: change.shiftText,
      shiftLength: change.shiftLength,
      shiftPace: change.shiftPace,
      adoptionShift: change.adoptionShift,
      aiShare: share ? share.value : null,
    },
    traits: t.traits,
    share,
    change,
  };
}

const BOT_NAME = /\[bot\]$|^(dependabot|renovate|github-actions)\b/i;
const CONVENTIONAL = /^(feat|fix|chore|docs|refactor|test|tests|style|perf|build|ci|revert)(\([^)]*\))?!?:\s/i;
const IMPERATIVE = /^(Add|Adds|Added|Fix|Update|Implement|Refactor|Remove|Improve|Create|Enhance|Introduce|Ensure|Replace|Move|Rename|Simplify|Support)\b/;
const AGENT_WORDS =
  /\b(comprehensive|enhanc(e|es|ed|ing|ement)|robust|streamlin(e|es|ed|ing)|leverag(e|es|ed|ing)|seamless(ly)?|ensur(e|es|ed|ing)|improved?\s+(error handling|readability|maintainability)|for better)\b/i;
const BULLET = /^\s*([-*•]|\d+\.)\s+\S/;
const PR_SUMMARY = /^\s*(#{1,4}\s*)?(\*\*)?(summary|overview|what('s| is) changed|changes)(\*\*)?\s*:?\s*$/im;
const PR_TESTS = /^\s*(#{1,4}\s*)?(\*\*)?(test plan|testing|how to test|test(s)? done|verification)(\*\*)?\s*:?\s*$/im;

const parseMs = (iso: string | null | undefined) => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN);
const share = (n: number, d: number) => (d > 0 ? n / d : null);

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** FNV-1a of a repo name: the share bootstrap's seed, so a repo always gets the same range. */
export function seedOf(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.toLowerCase().charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Who wrote a commit: their GitHub login, else their email, else their name. */
function authorKey(c: CommitNode): string {
  const a = c.author;
  return (a?.user?.login ?? a?.email ?? a?.name ?? '?').toLowerCase();
}

/** A commit that counts as work: not a merge, not from a bot account. */
export function isWork(c: CommitNode | null | undefined): c is CommitNode {
  if (!c || c.parents.totalCount >= 2) return false;
  const name = c.author?.name ?? '';
  return !BOT_NAME.test(name);
}

/**
 * Measure every signal. Pure; tolerates empty arrays and missing stats. Without a text model the
 * two text signals are null (not measured), so they move nothing.
 */
export function extractFeatures(scan: ScanData, textModel: TextModel | null = null): Features {
  const work = scan.commits.filter(isWork);
  const n = work.length;
  const messages = work.map((c) => withoutSignatures(c.message).trim());
  const subjects = messages.map((m) => (m.split('\n', 1)[0] ?? '').trim());
  const bodies = messages.map((m) =>
    m
      .split('\n')
      .slice(1)
      .filter((l) => l.trim() !== ''),
  );

  // Timing, measured PER AUTHOR: in a big project many people commit at once and around the
  // clock, which says nothing about AI. One person's commits minutes apart, in long bursts or at
  // every hour of the day is the signal.
  const byAuthor = new Map<string, CommitNode[]>();
  for (const c of work) {
    const key = authorKey(c);
    const list = byAuthor.get(key);
    if (list) list.push(c);
    else byAuthor.set(key, [c]);
  }
  let quick = 0;
  let pairs = 0;
  let timed = 0;
  let inBursts = 0;
  let burstCount = 0;
  const authorDays = new Set<string>();
  let entropySum = 0;
  let entropyWeight = 0;
  for (const [key, commits] of byAuthor) {
    const times = commits
      .map((c) => parseMs(c.authoredDate))
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b);
    timed += times.length;
    for (let i = 1; i < times.length; i++) if ((times[i] ?? 0) - (times[i - 1] ?? 0) <= 10 * 60_000) quick++;
    pairs += Math.max(0, times.length - 1);
    const bursts = findBursts(commits);
    burstCount += bursts.length;
    inBursts += bursts.reduce((s, b) => s + b.commits.length, 0);
    for (const t of times) authorDays.add(`${key}|${new Date(t).toISOString().slice(0, 10)}`);
    if (times.length >= 5) {
      const hours = new Array<number>(24).fill(0);
      for (const t of times) hours[new Date(t).getUTCHours()] = (hours[new Date(t).getUTCHours()] ?? 0) + 1;
      let entropy = 0;
      for (const h of hours) {
        if (h === 0) continue;
        const p = h / times.length;
        entropy -= p * Math.log2(p);
      }
      entropySum += (entropy / Math.log2(24)) * times.length;
      entropyWeight += times.length;
    }
  }

  // Message style
  const subjectLens = subjects.map((s) => s.length);
  const meanLen = subjectLens.length > 0 ? subjectLens.reduce((a, b) => a + b, 0) / subjectLens.length : 0;
  const sd =
    subjectLens.length > 1 ? Math.sqrt(subjectLens.reduce((a, b) => a + (b - meanLen) ** 2, 0) / subjectLens.length) : 0;

  // Pull requests (bot authors left out, like the signatures)
  const prs = scan.prs.filter((p) => p && p.author?.__typename !== 'Bot');
  const prBodies = prs.map((p) => withoutSignatures(cleanBody(p.body ?? '')).trim());
  const m = prBodies.length;
  const prChars = prBodies.map((b) => b.length);

  // Sizes: stats exist for every commit only in small repos; the root commit always has them.
  const withStats = work.filter((c) => typeof c.additions === 'number' && typeof c.deletions === 'number');
  const statsComplete = n > 0 && withStats.length === n;
  const sizes = withStats.map((c) => (c.additions ?? 0) + (c.deletions ?? 0));
  const totalAdded = withStats.reduce((s, c) => s + (c.additions ?? 0), 0);
  const maxAdded = withStats.reduce((s, c) => Math.max(s, c.additions ?? 0), 0);
  const root = scan.rootCommit;
  const times = work.map((c) => parseMs(c.authoredDate)).filter((t) => Number.isFinite(t));
  const oldest = times.length > 0 ? Math.min(...times) : Number.NaN;
  const newest = times.length > 0 ? Math.max(...times) : Number.NaN;
  const firstDate = root?.committedDate ?? (Number.isFinite(oldest) ? new Date(oldest).toISOString() : null);
  const adoption = adoptionDate(scan);
  const derived = textDerived(textModel, {
    commits: work.map((c) => ({
      text: c.message,
      date: c.authoredDate,
      author: authorKey(c),
      lines: typeof c.additions === 'number' && typeof c.deletions === 'number' ? c.additions + c.deletions : null,
    })),
    prs: prs.map((p) => `${p.title}\n\n${p.body ?? ''}`),
    adoption,
    firstDate,
    seed: seedOf(scan.repo.nameWithOwner),
  });

  const values: FeatureValues = {
    quickSuccession: pairs > 0 ? quick / pairs : null,
    burstShare: share(inBursts, n),
    commitsPerDay: authorDays.size > 0 ? Math.log2(1 + timed / authorDays.size) : null,
    hourSpread: entropyWeight > 0 ? entropySum / entropyWeight : null,
    bodyShare: share(bodies.filter((b) => b.length > 0).length, n),
    bulletBodies: share(bodies.filter((b) => b.filter((l) => BULLET.test(l)).length >= 2).length, n),
    bodyLines: n > 0 ? Math.log2(1 + bodies.reduce((s, b) => s + b.length, 0) / n) : null,
    subjectLength: n > 0 ? meanLen : null,
    subjectUniformity: n > 1 && meanLen > 0 ? 1 - Math.min(1, sd / meanLen) : null,
    conventional: share(subjects.filter((s) => CONVENTIONAL.test(s)).length, n),
    agentWords: share(messages.filter((s) => AGENT_WORDS.test(s)).length, n),
    imperativeTitles: share(subjects.filter((s) => IMPERATIVE.test(s)).length, n),
    prTemplate: share(prBodies.filter((b) => PR_SUMMARY.test(b) && PR_TESTS.test(b)).length, m),
    prBullets: share(prBodies.filter((b) => b.split('\n').filter((l) => BULLET.test(l)).length >= 3).length, m),
    prBodyLength: m > 0 ? Math.log2(1 + median(prChars)) : null,
    bigCommits: statsComplete ? share(sizes.filter((s) => s >= 500).length, n) : null,
    firstCommitSize: root ? Math.log10(1 + root.additions) : null,
    singleDrop: statsComplete && !scan.limits.hit.commits && totalAdded >= 200 ? maxAdded / totalAdded : null,
    ...derived.values,
    ...codeStyleValues(scan.codeSamples),
  };
  return {
    values,
    commitCount: n,
    prCount: m,
    extra: {
      bursts: burstCount,
      medianPrChars: Math.round(median(prChars)),
      rootAdditions: root ? root.additions : null,
      textTraits: derived.traits,
      spanDays: Number.isFinite(newest - oldest) ? (newest - oldest) / 86_400_000 : 0,
      squashShare: n > 0 ? subjects.filter((x) => /\(#\d+\)\s*$/.test(x)).length / n : 0,
      authors: byAuthor.size,
      firstDate,
      adoptionDate: adoption,
      share: derived.share,
      codeSamples: (scan.codeSamples ?? []).filter((x) => x.lines >= 5).length,
      bornWithAi: derived.change?.bornWithAi ?? (adoption !== null && firstDate !== null && Date.parse(adoption) - Date.parse(firstDate) <= 14 * 86_400_000),
    },
  };
}

/* ========================================================================================
 * The pattern model
 * ======================================================================================== */

export interface FeatureWeights {
  mean: number;
  std: number;
  weight: number;
}

export interface EstimateModel {
  version: number;
  intercept: number;
  features: Record<FeatureId, FeatureWeights>;
  /** Held-out accuracy of the pattern model alone (signatures hidden); null before tuning. */
  accuracy: number | null;
  testRepos: number;
  trainRepos: number;
  /**
   * Cap pattern-only verdicts at "Partly AI-built" when there is almost no AI on the record (see
   * LOW_PROOF). train.ts turns it on while the model is not yet accurate enough on modern repos
   * with little declared AI use.
   */
  lowProofCap: boolean;
  /** Held-out accuracy by kind of repo (patterns alone), shown on the report. */
  accuracyByKind?: Partial<Record<RepoKind, { accuracy: number; repos: number }>>;
}

export const MODEL: EstimateModel = model as EstimateModel;

/** Fewer commits or PRs -> signals count for less (pulled towards the average repo). */
export const SHRINK = { commits: 20, prs: 10 } as const;

const PR_FEATURES: ReadonlySet<FeatureId> = new Set(['prTemplate', 'prBullets', 'prBodyLength', 'textPrs']);

/** Standardised, shrunk signal values: what the regression multiplies by its weights. */
export function featureVector(f: Features, m: EstimateModel = MODEL): Record<FeatureId, number> {
  const out = {} as Record<FeatureId, number>;
  const shrinkC = f.commitCount / (f.commitCount + SHRINK.commits);
  const shrinkP = f.prCount / (f.prCount + SHRINK.prs);
  for (const id of FEATURE_IDS) {
    const v = f.values[id];
    const w = m.features[id] as FeatureWeights | undefined;
    if (v === null || v === undefined || !Number.isFinite(v) || !w || w.std <= 0) {
      out[id] = 0;
      continue;
    }
    const z = Math.max(-4, Math.min(4, (v - w.mean) / w.std));
    out[id] = z * (PR_FEATURES.has(id) ? shrinkP : shrinkC);
  }
  return out;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** The pattern model's chance (0..1) and each signal's push on the log-odds scale. */
export function patternChance(f: Features, m: EstimateModel = MODEL): { chance: number; logit: number; effects: Record<FeatureId, number> } {
  const x = featureVector(f, m);
  const effects = {} as Record<FeatureId, number>;
  let logit = m.intercept;
  for (const id of FEATURE_IDS) {
    effects[id] = ((m.features[id] as FeatureWeights | undefined)?.weight ?? 0) * x[id];
    logit += effects[id];
  }
  return { chance: sigmoid(logit), logit, effects };
}

/* ========================================================================================
 * Proof layer and the final estimate
 * ======================================================================================== */

/** Hand-set pushes on the log-odds scale for proof below the 30% bar (see the file comment). */
export const EVIDENCE_WEIGHTS = {
  /** Any declared AI use at all... */
  declaredAny: 0.6,
  /** ...plus this much per whole share declared (10% declared -> +0.6). */
  declaredPerShare: 6,
  /**
   * An AI tool config file (CLAUDE.md, AGENTS.md, .cursor/, ...) in the repo. Small: most big
   * projects now have one (42 of 50 in the December 2026 check), often as an AI policy. It shows
   * AI tools are allowed, not how much they are used.
   */
  configFiles: 0.25,
  /** An unverified (tier C) coding agent in the history. */
  unverifiedAgents: 0.5,
  /**
   * Merged pull requests from agent-named branches (claude/..., codex/...): this much per whole
   * share of PRs (10% -> +0.4), up to agentBranchesMax, and nothing below agentBranchesMinShare
   * (one agent PR among 200 says little).
   */
  agentBranchesPerShare: 4,
  agentBranchesMax: 1.0,
  agentBranchesMinShare: 0.02,
} as const;

/** Chance shown when declared AI use alone reaches ESTIMATE_SHARE. */
export const DECLARED_CHANCE = 0.99;

/**
 * The low-proof cap (on while MODEL.lowProofCap is true): when under `share` of sampled commits
 * and of merged PRs carry AI signatures or declarations, and under `branchShare` of PRs come from
 * agent-named branches, the verdict rests on patterns alone, so the chance is held at `chance`
 * ("Partly AI-built" at most).
 */
export const LOW_PROOF = { share: 0.05, branchShare: 0.1, chance: 0.69 } as const;

/** Share of merged PRs (bots included: copilot-swe-agent opens its own) from agent-named branches. */
export function agentBranchShare(scan: ScanData): { share: number; count: number } {
  const prs = scan.prs.filter((p) => p !== null);
  const count = prs.filter((p) => AGENT_BRANCH.test(p.headRefName)).length;
  return { share: prs.length > 0 ? count / prs.length : 0, count };
}

export function verdictFor(chance: number): Verdict {
  if (chance >= VERDICT_THRESHOLDS.likelyAi) return 'likely-ai';
  if (chance >= VERDICT_THRESHOLDS.partlyAi) return 'partly-ai';
  return 'likely-human';
}

const pct = (x: number) => `${String(Math.round(x * 100))}%`;

/** Plain-words text for a signal, by whether its value is high or low for a repo. */
function featureText(id: FeatureId, f: Features, high: boolean): string {
  const v = f.values[id] ?? 0;
  switch (id) {
    case 'quickSuccession':
      return high
        ? `${pct(v)} of commits came within 10 minutes of the same author's previous one`
        : "Each author's commits are spread out over time";
    case 'burstShare':
      if (!high) return f.extra.bursts === 0 ? 'No big bursts of commits from one author' : 'Few commits arrived in bursts';
      return v >= 0.5
        ? `Most commits arrived in ${String(f.extra.bursts)} burst${f.extra.bursts === 1 ? '' : 's'} (10 or more from one author within 3 hours)`
        : `${pct(v)} of commits arrived in bursts of 10 or more from one author within 3 hours`;
    case 'commitsPerDay': {
      const perDay = Math.round(2 ** v - 1);
      return high
        ? `About ${String(perDay)} commits per author on each day they work`
        : `A steady pace of about ${String(Math.max(1, perDay))} commits per author on each day they work`;
    }
    case 'hourSpread':
      return high ? 'Each author commits at all hours of the day' : 'Authors keep to regular hours';
    case 'bodyShare':
      return high ? `${pct(v)} of commit messages have a detailed body` : 'Most commit messages are a single line';
    case 'bulletBodies':
      return high ? `Commit messages read like an AI agent's: ${pct(v)} have bullet-point bodies` : 'Few commit messages use bullet-point bodies';
    case 'bodyLines':
      return high ? 'Commit messages are long and detailed' : 'Commit messages are short';
    case 'subjectLength':
      return high ? `Commit titles are long (about ${String(Math.round(v))} characters)` : `Commit titles are short (about ${String(Math.round(v))} characters)`;
    case 'subjectUniformity':
      return high ? 'Commit titles are unusually uniform' : 'Commit titles vary a lot, like hand-written ones';
    case 'conventional':
      return high ? `${pct(v)} of commit titles use the "feat: / fix:" style` : 'Few commit titles use the "feat: / fix:" style';
    case 'agentWords':
      return high ? 'Commit messages often use words like "comprehensive", "enhance" and "robust"' : 'Commit messages rarely use AI-typical words';
    case 'imperativeTitles':
      return high ? `${pct(v)} of commit titles start with words like "Add" or "Implement"` : 'Commit titles are worded freely';
    case 'prTemplate':
      return high ? `${pct(v)} of pull requests use a "Summary / Test plan" layout` : 'Pull request descriptions follow no AI-style template';
    case 'prBullets':
      return high ? 'Pull request descriptions are long bullet lists' : 'Pull request descriptions are not bullet lists';
    case 'prBodyLength':
      return high ? `Pull request descriptions are long (about ${String(f.extra.medianPrChars)} characters)` : 'Pull request descriptions are brief';
    case 'bigCommits':
      return high ? `${pct(v)} of commits change 500 or more lines at once` : 'Commits are small and step by step';
    case 'firstCommitSize':
      return high ? `The first commit added ${String(f.extra.rootAdditions ?? 0)} lines at once` : 'The project started small';
    case 'singleDrop':
      return high ? `One commit brought ${pct(v)} of all added code` : 'Code was added gradually';
    case 'textCommits': {
      const t = f.extra.textTraits.commits;
      return high
        ? `Commit messages read like an AI agent's${t.length > 0 ? `: ${t.join(' and ')}` : ''}`
        : "Commit messages read like a person's";
    }
    case 'shiftText':
      return high ? "Commit messages started reading more like an AI agent's at one point in the history" : 'The writing style stayed the same over the history';
    case 'shiftLength':
      return high ? 'Commit messages got much longer at one point in the history' : 'Commit message length stayed steady over the history';
    case 'shiftPace':
      return high ? 'Authors started committing much faster at one point in the history' : 'The pace of commits stayed steady';
    case 'adoptionShift':
      return high ? "Commit messages read more like an AI agent's after the AI config files were added" : 'The writing did not change when AI config files were added';
    case 'codeComments':
      return high ? 'Recent code has more comments than older code in this repo' : 'Recent code has no more comments than older code in this repo';
    case 'codeLineLength':
      return high ? 'Recent code has longer lines than older code in this repo' : 'Recent code lines are no longer than older ones';
    case 'codeConditionals':
      return high ? 'Recent code has more if/else branches per line than older code' : 'Recent code branches no more than older code';
    case 'codeBroadCatch':
      return high ? 'Recent code catches all errors broadly more often than older code' : 'Recent code catches errors no more broadly than older code';
    case 'codeIdentLength':
      return high ? 'Recent code uses longer names than older code in this repo' : 'Recent code uses names as short as older code';
    case 'aiShare': {
      const sh = f.extra.share;
      return high
        ? `About ${pct(sh?.value ?? v)} of the work reads like an AI agent's (range ${pct(sh?.low ?? v)}–${pct(sh?.high ?? v)})`
        : `Little of the work reads like an AI agent's (about ${pct(sh?.value ?? v)})`;
    }
    case 'textPrs': {
      const t = f.extra.textTraits.prs;
      return high
        ? `Pull request descriptions read like an AI agent's${t.length > 0 ? `: ${t.join(' and ')}` : ''}`
        : "Pull request descriptions read like a person's";
    }
  }
}

export interface EstimateInputs {
  scan: ScanData;
  report: Pick<Report, 'headline' | 'repoEvidence' | 'unverified' | 'patterns'> & Partial<Pick<Report, 'evidence'>>;
}

/** What the proof layer reads: the shares and counts the scan's proof gives. */
export interface ProofSummary {
  /** Declared (tier A/B) share of sampled commits and of merged PRs. */
  commitsShare: number;
  prsShare: number;
  /**
   * Like the larger of the two shares, but without items whose only proof is a ticked disclosure box
   * (EvidenceKind 'disclosure'): only this share can trigger the 30%-declared rule. Missing = same.
   */
  strongShare?: number;
  /** AI config files found (paths or tool names, for the reason text). */
  configFiles: string[];
  /** Tier C (unverified agent) items. */
  unverified: number;
  /** Merged PRs from agent-named branches: share and count. */
  branchShare: number;
  branchCount: number;
}

/** Share of items with proof other than a ticked disclosure box alone. Pure. */
export function strongDeclaredShare(report: Pick<Report, 'evidence' | 'headline'>): number {
  const of = (key: 'commit' | 'pr', h: Report['headline']['commits']) => {
    if (h.sampleSize === 0) return 0;
    let n = 0;
    for (const items of evidenceByItem(report.evidence, key).values()) if (items.some((e) => e.kind !== 'disclosure')) n++;
    return n / h.sampleSize;
  };
  return Math.max(of('commit', report.headline.commits), of('pr', report.headline.prs));
}

export function proofSummary(scan: ScanData, report: EstimateInputs['report']): ProofSummary {
  const shareOf = (h: Report['headline']['commits']) => (h.sampleSize > 0 ? h.declared / h.sampleSize : 0);
  const branches = agentBranchShare(scan);
  return {
    commitsShare: shareOf(report.headline.commits),
    prsShare: shareOf(report.headline.prs),
    strongShare: report.evidence ? strongDeclaredShare({ evidence: report.evidence, headline: report.headline }) : undefined,
    configFiles: report.repoEvidence.map((e) => (e.subject.type === 'file' ? e.subject.path : e.tool)),
    unverified: report.unverified.length,
    branchShare: branches.share,
    branchCount: branches.count,
  };
}

/** The estimate for a scan, given the proof analyze() already found. Pure. */
export function estimate({ scan, report }: EstimateInputs, m: EstimateModel = MODEL, textModel: TextModel | null = null): Estimate {
  return estimateFromParts(extractFeatures(scan, textModel), proofSummary(scan, report), m);
}

/** The estimate from measured signals and the proof summary (training uses this directly). Pure. */
export function estimateFromParts(f: Features, proof: ProofSummary, m: EstimateModel = MODEL): Estimate {
  const p = patternChance(f, m);
  const { commitsShare, prsShare } = proof;
  const declared = Math.max(commitsShare, prsShare);
  const strong = Math.min(declared, proof.strongShare ?? declared);
  const declaredOn = prsShare > commitsShare ? 'merged pull requests' : 'commits';

  const reasons: EstimateReason[] = [];
  let logit = p.logit;

  if (declared > 0) {
    const effect = EVIDENCE_WEIGHTS.declaredAny + EVIDENCE_WEIGHTS.declaredPerShare * declared;
    reasons.push({
      id: 'declared',
      text: `${declared < 0.01 ? 'Under 1%' : `${String(Math.floor(declared * 100))}%`} of ${declaredOn} carry an AI tool's signature or a declaration${
        strong < declared ? ` (${strong < 0.01 ? 'under 1%' : `${String(Math.floor(strong * 100))}%`} say the AI wrote code; the rest only disclose AI help)` : ''
      }`,
      direction: 'up',
      effect: strong >= ESTIMATE_SHARE ? 100 : effect,
    });
    logit += effect;
  }
  if (proof.configFiles.length > 0) {
    const names = proof.configFiles;
    const shown = names.slice(0, 2).join(' and ');
    reasons.push({
      id: 'config-files',
      text: `${shown}${names.length > 2 ? ' and more' : ''} in the repo (AI tool instructions)`,
      direction: 'up',
      effect: EVIDENCE_WEIGHTS.configFiles,
    });
    logit += EVIDENCE_WEIGHTS.configFiles;
  }
  if (proof.unverified > 0) {
    reasons.push({ id: 'unverified-agents', text: 'A coding agent appears in the history', direction: 'up', effect: EVIDENCE_WEIGHTS.unverifiedAgents });
    logit += EVIDENCE_WEIGHTS.unverifiedAgents;
  }
  const branches = { share: proof.branchShare, count: proof.branchCount };
  if (branches.count >= 2 && branches.share >= EVIDENCE_WEIGHTS.agentBranchesMinShare) {
    const effect = Math.min(EVIDENCE_WEIGHTS.agentBranchesMax, EVIDENCE_WEIGHTS.agentBranchesPerShare * branches.share);
    reasons.push({
      id: 'agent-branches',
      text: `${String(Math.floor(branches.share * 100))}% of merged pull requests come from AI agent branches (like "claude/…" or "codex/…")`,
      direction: 'up',
      effect,
    });
    logit += effect;
  }

  for (const id of FEATURE_IDS) {
    const effect = p.effects[id];
    if (Math.abs(effect) < 0.05 || f.values[id] === null) continue;
    const high = (f.values[id] ?? 0) >= ((m.features[id] as FeatureWeights | undefined)?.mean ?? 0);
    reasons.push({ id, text: featureText(id, f, high), direction: effect > 0 ? 'up' : 'down', effect });
  }

  const basis = strong >= ESTIMATE_SHARE ? 'declared' : 'patterns';
  let chance = basis === 'declared' ? DECLARED_CHANCE : sigmoid(logit);
  let capReason: EstimateReason | null = null;
  if (m.lowProofCap && basis === 'patterns' && declared < LOW_PROOF.share && branches.share < LOW_PROOF.branchShare && chance > LOW_PROOF.chance) {
    const capped = Math.log(LOW_PROOF.chance / (1 - LOW_PROOF.chance));
    capReason = {
      id: 'low-proof',
      text: `Little AI use on the record: under ${pct(LOW_PROOF.share)} of commits and pull requests carry AI signatures`,
      direction: 'down',
      effect: capped - logit,
    };
    chance = LOW_PROOF.chance;
  }
  const share = basis === 'patterns' ? f.extra.share : null;
  const hard = basis === 'patterns' ? hardReasons(f, p.effects) : [];
  const tooLittle = f.commitCount < CANT_TELL.minCommits;
  const spans = share !== null && share.low < ESTIMATE_SHARE && share.high > ESTIMATE_SHARE && share.high - share.low >= CANT_TELL.width;
  const verdict: Verdict = basis === 'patterns' && (tooLittle || spans) ? 'cant-tell' : verdictFor(chance);

  // Strongest first; keep 3-5, preferring reasons that agree with the verdict.
  const agrees = (r: EstimateReason) =>
    verdict === 'likely-human' || (verdict === 'cant-tell' && chance < 0.5) ? r.direction === 'down' : r.direction === 'up';
  const ranked = [...reasons].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || (a.id < b.id ? -1 : 1));
  const primary = ranked.filter(agrees);
  const other = ranked.filter((r) => !agrees(r));
  const top = [...primary.slice(0, 5)];
  for (const r of other) {
    if (top.length >= 3) break;
    top.push(r);
  }
  // Up to one counter-signal, if room, so the reasons are not one-sided.
  if (top.length < 5 && other[0] && !top.includes(other[0]) && Math.abs(other[0].effect) >= 0.3) top.push(other[0]);
  // The cap always says why the verdict stopped at "Partly AI-built".
  const shown = top.slice(0, 5);
  if (capReason) {
    if (shown.length >= 5) shown.pop();
    shown.push(capReason);
  }

  return {
    verdict,
    chance,
    percent: Math.max(1, Math.min(99, Math.round(chance * 100))),
    basis,
    reasons: shown,
    model: { version: m.version, accuracy: m.accuracy, testRepos: m.testRepos },
    share: share ? { value: share.value, low: share.low, high: share.high } : null,
    hard,
    kindAccuracy: kindAccuracyFor(f, m),
  };
}

function kindAccuracyFor(f: Features, m: EstimateModel): Estimate['kindAccuracy'] {
  const kind: RepoKind = f.extra.authors >= 5 ? 'team' : 'small';
  const a = m.accuracyByKind?.[kind];
  return a ? { kind, label: REPO_KIND_LABEL[kind], accuracy: a.accuracy, repos: a.repos } : null;
}

const TEXT_IDS: ReadonlySet<FeatureId> = new Set(['textCommits', 'textPrs', 'aiShare', 'shiftText', 'adoptionShift']);

/** Why this repo is hard to judge (patterns basis), most important first, at most 3. Pure. */
export function hardReasons(f: Features, effects: Partial<Record<FeatureId, number>>): HardReason[] {
  const out: HardReason[] = [];
  const days = Math.round(f.extra.spanDays);
  if (f.commitCount < 50 || f.extra.spanDays < 21) {
    out.push({
      id: 'little-history',
      text: `Only ${String(f.commitCount)} commit${f.commitCount === 1 ? '' : 's'} over ${String(days)} day${days === 1 ? '' : 's'}: not enough history to compare patterns.`,
    });
  }
  if (f.extra.bornWithAi) {
    out.push({ id: 'born-with-ai', text: 'AI tools were set up from the first commits, so there is no "before" to compare with.' });
  }
  const sh = f.extra.share;
  if (sh && sh.low < ESTIMATE_SHARE && sh.high > ESTIMATE_SHARE) {
    out.push({ id: 'disagree', text: `The estimated AI share (${pct(sh.low)}–${pct(sh.high)}) spans the 30% line.` });
  } else {
    let text = 0;
    let other = 0;
    for (const [id, e] of Object.entries(effects) as Array<[FeatureId, number]>) {
      if (TEXT_IDS.has(id)) text += e;
      else other += e;
    }
    if ((text >= 0.4 && other <= -0.4) || (text <= -0.4 && other >= 0.4)) {
      out.push({
        id: 'disagree',
        text: text > 0 ? "Signals point different ways: the writing reads like an agent's, the timing like a person's." : "Signals point different ways: the timing looks like an agent's, the writing like a person's.",
      });
    }
  }
  if (f.extra.squashShare >= 0.6 && f.prCount > 0) {
    out.push({ id: 'squash', text: 'Pull requests are squashed into single commits, which hides how the work was done.' });
  }
  const conv = f.values.conventional ?? 0;
  const uni = f.values.subjectUniformity ?? 0;
  if ((conv >= 0.8 || uni >= 0.85) && f.extra.authors >= 3) {
    out.push({ id: 'templated', text: 'Commit messages follow a template, which hides how they were written.' });
  }
  if (f.prCount < 10 || f.extra.medianPrChars < 40) {
    out.push({ id: 'few-prs', text: 'Few pull request descriptions to read.' });
  }
  return out.slice(0, 3);
}
