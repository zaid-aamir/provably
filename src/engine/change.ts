/**
 * Signals that compare a repo with ITS OWN past, and the estimated AI share with a range.
 * Pure and deterministic (the bootstrap uses a seeded generator).
 *
 * Change vs own past: raw levels (message length, pace) mostly measure team size and project era,
 * so only BEFORE/AFTER differences are used, per author. For each author with enough commits over
 * enough weeks, a CUSUM-style search finds the point where their text-model score shifts most;
 * the shift there (and the length and pace ratios at the same point) are averaged over authors.
 * If an AI config file has a first-added date inside the history, the same before/after
 * comparison is made at that date ("adoption shift").
 *
 * AI share: adjusted classify-and-count. The share of texts the text model flags is corrected
 * for its measured error rates: (flagged - FPR) / (TPR - FPR), commits weighted by lines changed
 * (capped, so one vendored dump does not decide it) when every commit's size is known. A
 * bootstrap over the commits and PRs gives the 10th-90th percentile range.
 */

export interface LightCommit {
  /** ISO authored date. */
  date: string;
  author: string;
  /** Masked text length (characters), for the length ratio. */
  length: number;
  /** Text-model score 0..1. */
  score: number;
  /** Lines changed, when known. */
  lines: number | null;
}

export interface ChangeSignals {
  /** Score after minus before at each author's change point, commit-weighted (null: not measurable). */
  shiftText: number | null;
  /** log2 ratio of mean message length after/before at the same points. */
  shiftLength: number | null;
  /** log2 ratio of commits per active day after/before. */
  shiftPace: number | null;
  /** Score after minus before the AI adoption date (per author, commit-weighted). */
  adoptionShift: number | null;
  /** AI config files were added within two weeks of the first commit: there is no "before". */
  bornWithAi: boolean;
  /** Authors with enough history to compare. */
  authorsChecked: number;
}

/** An author needs this many commits, over at least this many days, to be compared with their past. */
export const CHANGE_MIN = { commits: 16, days: 28, side: 6 } as const;

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(iso);
const mean = (xs: number[]) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function pace(list: LightCommit[]): number {
  const days = new Set(list.map((c) => c.date.slice(0, 10)));
  return list.length / Math.max(1, days.size);
}

export function changeSignals(commits: readonly LightCommit[], adoption: string | null, firstDate: string | null): ChangeSignals {
  const byAuthor = new Map<string, LightCommit[]>();
  for (const c of commits) {
    if (!Number.isFinite(ms(c.date))) continue;
    const list = byAuthor.get(c.author);
    if (list) list.push(c);
    else byAuthor.set(c.author, [c]);
  }
  let wSum = 0;
  let text = 0;
  let len = 0;
  let pc = 0;
  let authors = 0;
  let aSum = 0;
  let adopt = 0;
  for (const list0 of byAuthor.values()) {
    const list = [...list0].sort((a, b) => ms(a.date) - ms(b.date) || (a.date < b.date ? -1 : 1));
    const n = list.length;
    const span = n > 0 ? (ms(list[n - 1]?.date ?? '') - ms(list[0]?.date ?? '')) / DAY : 0;
    if (adoption !== null) {
      const before = list.filter((c) => c.date < adoption);
      const after = list.filter((c) => c.date >= adoption);
      if (before.length >= 4 && after.length >= 4) {
        adopt += (mean(after.map((c) => c.score)) - mean(before.map((c) => c.score))) * n;
        aSum += n;
      }
    }
    if (n < CHANGE_MIN.commits || span < CHANGE_MIN.days) continue;
    // CUSUM-style: the split with the largest standardised mean shift of the score.
    const prefix = [0];
    for (const c of list) prefix.push((prefix[prefix.length - 1] ?? 0) + c.score);
    let bestK = -1;
    let bestStat = -1;
    for (let k = CHANGE_MIN.side; k <= n - CHANGE_MIN.side; k++) {
      const d = ((prefix[n] ?? 0) - (prefix[k] ?? 0)) / (n - k) - (prefix[k] ?? 0) / k;
      const stat = Math.abs(d) * Math.sqrt((k * (n - k)) / n);
      if (stat > bestStat) {
        bestStat = stat;
        bestK = k;
      }
    }
    if (bestK < 0) continue;
    const before = list.slice(0, bestK);
    const after = list.slice(bestK);
    text += (mean(after.map((c) => c.score)) - mean(before.map((c) => c.score))) * n;
    len += Math.log2((1 + mean(after.map((c) => c.length))) / (1 + mean(before.map((c) => c.length)))) * n;
    pc += Math.log2(pace(after) / pace(before)) * n;
    wSum += n;
    authors++;
  }
  const bornWithAi = adoption !== null && firstDate !== null && ms(adoption) - ms(firstDate) <= 14 * DAY;
  return {
    shiftText: wSum > 0 ? text / wSum : null,
    shiftLength: wSum > 0 ? len / wSum : null,
    shiftPace: wSum > 0 ? pc / wSum : null,
    adoptionShift: aSum > 0 && !bornWithAi ? adopt / aSum : null,
    bornWithAi,
    authorsChecked: authors,
  };
}

/* ======================================================================================
 * AI share with a range
 * ==================================================================================== */

export interface ShareEstimate {
  /** Estimated share of the work written with AI, 0..1. */
  value: number;
  /** 10th and 90th percentile of the bootstrap. */
  low: number;
  high: number;
}

export interface Rates {
  tpr: number;
  fpr: number;
}

/** Lines above this count as this much (a vendored or generated dump must not decide the share). */
export const SHARE_LINE_CAP = 1000;
const BOOTSTRAP = 200;
/** PRs are used next to commits when there are at least this many. */
const MIN_PRS = 10;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function adjusted(flagged: number, r: Rates): number {
  const d = r.tpr - r.fpr;
  if (d <= 0.05) return flagged;
  return Math.max(0, Math.min(1, (flagged - r.fpr) / d));
}

interface Scored {
  flagged: boolean;
  weight: number;
}

function flaggedShare(items: readonly Scored[], pick: (i: number) => number, n: number): number {
  let w = 0;
  let f = 0;
  for (let j = 0; j < n; j++) {
    const it = items[pick(j)];
    if (!it) continue;
    w += it.weight;
    if (it.flagged) f += it.weight;
  }
  return w > 0 ? f / w : 0;
}

/**
 * The estimated AI share from per-text scores. Commits are weighted by lines changed when every
 * commit's size is known; PRs count when there are at least MIN_PRS. null without commits.
 */
export function shareEstimate(
  commits: ReadonlyArray<{ score: number; lines: number | null }>,
  prScores: readonly number[],
  thresholds: { commit: number; pr: number },
  rates: { commit: Rates; pr: Rates },
  seed: number,
): ShareEstimate | null {
  if (commits.length === 0) return null;
  const sized = commits.every((c) => c.lines !== null);
  const cs: Scored[] = commits.map((c) => ({
    flagged: c.score >= thresholds.commit,
    weight: sized ? Math.max(1, Math.min(SHARE_LINE_CAP, c.lines ?? 1)) : 1,
  }));
  const ps: Scored[] = prScores.map((s) => ({ flagged: s >= thresholds.pr, weight: 1 }));
  const usePrs = ps.length >= MIN_PRS;
  const combine = (c: number, p: number | null) => (p === null ? c : (c + p) / 2);
  const point = combine(
    adjusted(flaggedShare(cs, (j) => j, cs.length), rates.commit),
    usePrs ? adjusted(flaggedShare(ps, (j) => j, ps.length), rates.pr) : null,
  );
  const rand = rng(seed);
  const draws: number[] = [];
  for (let b = 0; b < BOOTSTRAP; b++) {
    const c = adjusted(flaggedShare(cs, () => Math.floor(rand() * cs.length), cs.length), rates.commit);
    const p = usePrs ? adjusted(flaggedShare(ps, () => Math.floor(rand() * ps.length), ps.length), rates.pr) : null;
    draws.push(combine(c, p));
  }
  draws.sort((a, b) => a - b);
  return { value: point, low: draws[Math.floor(BOOTSTRAP * 0.1)] ?? point, high: draws[Math.floor(BOOTSTRAP * 0.9)] ?? point };
}
