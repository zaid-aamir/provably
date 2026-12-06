/**
 * The AI estimate: "N% chance that 30% or more of this repo was built with AI", with a verdict
 * and the reasons that moved it most.
 *
 * Two layers, both deterministic (no clock, no randomness, no AI service):
 *  1. PATTERNS: a logistic regression over signals from the commits and pull requests
 *     (timing, bursts, sizes, message and PR style). AI signatures and declarations are removed
 *     from every message before these signals are measured, so the patterns learned to spot
 *     AI-heavy repos without seeing the proof. Weights live in ./estimate-model.json, written by
 *     scripts/estimate/train.ts from real repos (results: docs/estimate-validation.md).
 *  2. PROOF: what the scan found on the record. Declared AI use of 30% or more settles it
 *     ("Likely AI-built", near-certain). Smaller declared shares, AI config files, unverified
 *     agents and agent-named PR branches add fixed, hand-set amounts (EVIDENCE_WEIGHTS). They are
 *     rules, not learned, because the training labels themselves come from signatures.
 */
import model from './estimate-model.json';
import { cleanBody, detectText } from './detectors';
import { findBursts } from './insights';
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
  /** chance >= partlyAi (and below likelyAi) -> "Partly AI-built"; below -> "Likely human-built". */
  partlyAi: 0.4,
} as const;

export type Verdict = 'likely-ai' | 'partly-ai' | 'likely-human';

export const VERDICT_LABEL: Readonly<Record<Verdict, string>> = {
  'likely-ai': 'Likely AI-built',
  'partly-ai': 'Partly AI-built',
  'likely-human': 'Likely human-built',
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
] as const;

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
  extra: { bursts: number; medianPrChars: number; rootAdditions: number | null };
}

/** Lines that carry an AI signature, a declaration or a trailer are removed before measuring. */
const TRAILER = /^\s*(co-authored-by|signed-off-by|reviewed-by|change-id)\s*:/i;
const ROBOT = /\u{1F916}/u;

export function withoutSignatures(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !TRAILER.test(line) && !ROBOT.test(line) && detectText(line).length === 0)
    .join('\n');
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

function isWork(c: CommitNode | null | undefined): c is CommitNode {
  if (!c || c.parents.totalCount >= 2) return false;
  const name = c.author?.name ?? '';
  return !BOT_NAME.test(name);
}

/** Measure every signal. Pure; tolerates empty arrays and missing stats. */
export function extractFeatures(scan: ScanData): Features {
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

  // Timing
  const times = work
    .map((c) => parseMs(c.authoredDate))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);
  let quick = 0;
  for (let i = 1; i < times.length; i++) if ((times[i] ?? 0) - (times[i - 1] ?? 0) <= 10 * 60_000) quick++;
  const bursts = findBursts(work);
  const inBursts = bursts.reduce((s, b) => s + b.commits.length, 0);
  const days = new Set(times.map((t) => new Date(t).toISOString().slice(0, 10)));
  const hours = new Array<number>(24).fill(0);
  for (const t of times) hours[new Date(t).getUTCHours()] = (hours[new Date(t).getUTCHours()] ?? 0) + 1;
  let entropy = 0;
  for (const h of hours) {
    if (h === 0 || times.length === 0) continue;
    const p = h / times.length;
    entropy -= p * Math.log2(p);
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

  const values: FeatureValues = {
    quickSuccession: times.length > 1 ? quick / (times.length - 1) : null,
    burstShare: share(inBursts, n),
    commitsPerDay: days.size > 0 ? Math.log2(1 + times.length / days.size) : null,
    hourSpread: times.length > 1 ? entropy / Math.log2(24) : null,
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
  };
  return {
    values,
    commitCount: n,
    prCount: m,
    extra: { bursts: bursts.length, medianPrChars: Math.round(median(prChars)), rootAdditions: root ? root.additions : null },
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
}

export const MODEL: EstimateModel = model;

/** Fewer commits or PRs -> signals count for less (pulled towards the average repo). */
export const SHRINK = { commits: 20, prs: 10 } as const;

const PR_FEATURES: ReadonlySet<FeatureId> = new Set(['prTemplate', 'prBullets', 'prBodyLength']);

/** Standardised, shrunk signal values: what the regression multiplies by its weights. */
export function featureVector(f: Features, m: EstimateModel = MODEL): Record<FeatureId, number> {
  const out = {} as Record<FeatureId, number>;
  const shrinkC = f.commitCount / (f.commitCount + SHRINK.commits);
  const shrinkP = f.prCount / (f.prCount + SHRINK.prs);
  for (const id of FEATURE_IDS) {
    const v = f.values[id];
    const w = m.features[id];
    if (v === null || !Number.isFinite(v) || w.std <= 0) {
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
    effects[id] = m.features[id].weight * x[id];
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
  /** An AI tool config file (CLAUDE.md, AGENTS.md, .cursor/, ...) in the repo. */
  configFiles: 1.0,
  /** An unverified (tier C) coding agent in the history. */
  unverifiedAgents: 0.5,
  /** Pull requests from agent-named branches (claude/..., codex/...). */
  agentBranches: 0.5,
} as const;

/** Chance shown when declared AI use alone reaches ESTIMATE_SHARE. */
export const DECLARED_CHANCE = 0.99;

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
      return high ? `${pct(v)} of commits came within 10 minutes of the one before` : 'Commits are spread out over time';
    case 'burstShare':
      if (!high) return f.extra.bursts === 0 ? 'No big bursts of commits' : 'Few commits arrived in bursts';
      return v >= 0.5
        ? `Most commits arrived in ${String(f.extra.bursts)} burst${f.extra.bursts === 1 ? '' : 's'}`
        : `${pct(v)} of commits arrived in bursts of 10 or more within 3 hours`;
    case 'commitsPerDay': {
      const perDay = Math.round(2 ** v - 1);
      return high ? `About ${String(perDay)} commits on each active day` : `A steady pace of about ${String(Math.max(1, perDay))} commits per active day`;
    }
    case 'hourSpread':
      return high ? 'Commits land at all hours of the day' : 'Commits keep to regular hours';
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
  }
}

export interface EstimateInputs {
  scan: ScanData;
  report: Pick<Report, 'headline' | 'repoEvidence' | 'unverified' | 'patterns'>;
}

/** The estimate for a scan, given the proof analyze() already found. Pure. */
export function estimate({ scan, report }: EstimateInputs, m: EstimateModel = MODEL): Estimate {
  const f = extractFeatures(scan);
  const p = patternChance(f, m);

  const shareOf = (h: Report['headline']['commits']) => (h.sampleSize > 0 ? h.declared / h.sampleSize : 0);
  const commitsShare = shareOf(report.headline.commits);
  const prsShare = shareOf(report.headline.prs);
  const declared = Math.max(commitsShare, prsShare);
  const declaredOn = prsShare > commitsShare ? 'merged pull requests' : 'commits';

  const reasons: EstimateReason[] = [];
  let logit = p.logit;

  if (declared > 0) {
    const effect = EVIDENCE_WEIGHTS.declaredAny + EVIDENCE_WEIGHTS.declaredPerShare * declared;
    reasons.push({
      id: 'declared',
      text: `${declared < 0.01 ? 'Under 1%' : `${String(Math.floor(declared * 100))}%`} of ${declaredOn} carry an AI tool's signature or a declaration`,
      direction: 'up',
      effect: declared >= ESTIMATE_SHARE ? 100 : effect,
    });
    logit += effect;
  }
  if (report.repoEvidence.length > 0) {
    const names = report.repoEvidence.map((e) => (e.subject.type === 'file' ? e.subject.path : e.tool));
    const shown = names.slice(0, 2).join(' and ');
    reasons.push({
      id: 'config-files',
      text: `${shown}${names.length > 2 ? ' and more' : ''} in the repo (AI tool instructions)`,
      direction: 'up',
      effect: EVIDENCE_WEIGHTS.configFiles,
    });
    logit += EVIDENCE_WEIGHTS.configFiles;
  }
  if (report.unverified.length > 0) {
    reasons.push({ id: 'unverified-agents', text: 'A coding agent appears in the history', direction: 'up', effect: EVIDENCE_WEIGHTS.unverifiedAgents });
    logit += EVIDENCE_WEIGHTS.unverifiedAgents;
  }
  if (report.patterns.some((x) => x.kind === 'agent-branch-names')) {
    reasons.push({ id: 'agent-branches', text: 'Pull requests come from AI agent branches', direction: 'up', effect: EVIDENCE_WEIGHTS.agentBranches });
    logit += EVIDENCE_WEIGHTS.agentBranches;
  }

  for (const id of FEATURE_IDS) {
    const effect = p.effects[id];
    if (Math.abs(effect) < 0.05 || f.values[id] === null) continue;
    const high = (f.values[id] ?? 0) >= m.features[id].mean;
    reasons.push({ id, text: featureText(id, f, high), direction: effect > 0 ? 'up' : 'down', effect });
  }

  const basis = declared >= ESTIMATE_SHARE ? 'declared' : 'patterns';
  const chance = basis === 'declared' ? DECLARED_CHANCE : sigmoid(logit);
  const verdict = verdictFor(chance);

  // Strongest first; keep 3-5, preferring reasons that agree with the verdict.
  const agrees = (r: EstimateReason) => (verdict === 'likely-human' ? r.direction === 'down' : r.direction === 'up');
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

  return {
    verdict,
    chance,
    percent: Math.max(1, Math.min(99, Math.round(chance * 100))),
    basis,
    reasons: top.slice(0, 5),
    model: { version: m.version, accuracy: m.accuracy, testRepos: m.testRepos },
  };
}
