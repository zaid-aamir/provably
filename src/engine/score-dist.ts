/**
 * The DISTRIBUTION of the text model's item scores in one repo, as repo-level signals.
 *
 * Why (round 2 diagnosis, docs/estimate-validation.md): the text model scores single commit
 * messages and PR texts well, but the repo model used to see only their MEAN. A repo where a third
 * of the work is plainly agent-written and the rest is plainly human has an ordinary mean; the
 * upper part of the distribution, and which authors write like an agent, show it. Pure and
 * deterministic; the same code runs in the browser and in scripts/estimate/train.ts.
 */

export interface ScoredCommit {
  score: number;
  author: string;
  /** ISO date. */
  date: string;
}

export interface ScoreDistribution {
  /** Commit-message scores. */
  cMedian: number | null;
  cP75: number | null;
  cP90: number | null;
  /** Mean log-odds of the scores (keeps confident items from being squashed near 0 or 1). */
  cLogit: number | null;
  /** Share of commits scoring at or above 0.5 / 0.7 / 0.85. */
  cOver50: number | null;
  cOver70: number | null;
  cOver85: number | null;
  /** Highest mean score of any author with at least AUTHOR_MIN commits. */
  cTopAuthor: number | null;
  /** Share of commits written by authors whose mean score is at least AGENT_AUTHOR. */
  cAgentAuthors: number | null;
  /** Mean score of the newest third of commits minus the oldest third. */
  cTrend: number | null;
  /** PR-text scores. */
  pMedian: number | null;
  pP75: number | null;
  pLogit: number | null;
  pOver50: number | null;
  pOver70: number | null;
  pOver85: number | null;
  pTrend: number | null;
}

export const DIST_IDS = [
  'cMedian',
  'cP75',
  'cP90',
  'cLogit',
  'cOver50',
  'cOver70',
  'cOver85',
  'cTopAuthor',
  'cAgentAuthors',
  'cTrend',
  'pMedian',
  'pP75',
  'pLogit',
  'pOver50',
  'pOver70',
  'pOver85',
  'pTrend',
] as const satisfies ReadonlyArray<keyof ScoreDistribution>;

/** An author needs this many commits to have a mean of their own. */
export const AUTHOR_MIN = 8;
/** An author whose mean score is at least this writes like an agent. */
export const AGENT_AUTHOR = 0.6;
/** Fewer items than this: the distribution is not measured (null). */
const MIN_ITEMS = 5;

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return a + (b - a) * (pos - lo);
}

const mean = (xs: readonly number[]) => (xs.length > 0 ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const logit = (p: number) => {
  const q = Math.min(1 - 1e-4, Math.max(1e-4, p));
  return Math.log(q / (1 - q));
};
const over = (xs: readonly number[], t: number) => xs.filter((x) => x >= t).length / xs.length;

/** Newest third minus oldest third (by date; undated items are skipped). */
function trend(items: ReadonlyArray<{ score: number; date: string }>): number | null {
  const dated = items.filter((x) => Number.isFinite(Date.parse(x.date))).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (dated.length < 3 * MIN_ITEMS) return null;
  const k = Math.floor(dated.length / 3);
  return mean(dated.slice(-k).map((x) => x.score)) - mean(dated.slice(0, k).map((x) => x.score));
}

export function scoreDistribution(commits: readonly ScoredCommit[], prs: ReadonlyArray<{ score: number; date: string }>): ScoreDistribution {
  const c = commits.map((x) => x.score).sort((a, b) => a - b);
  const p = prs.map((x) => x.score).sort((a, b) => a - b);
  const hasC = c.length >= MIN_ITEMS;
  const hasP = p.length >= MIN_ITEMS;

  let topAuthor: number | null = null;
  let agentShare: number | null = null;
  if (hasC) {
    const byAuthor = new Map<string, number[]>();
    for (const x of commits) {
      const list = byAuthor.get(x.author);
      if (list) list.push(x.score);
      else byAuthor.set(x.author, [x.score]);
    }
    let agentCommits = 0;
    for (const list of byAuthor.values()) {
      const m = mean(list);
      if (list.length >= AUTHOR_MIN) topAuthor = Math.max(topAuthor ?? 0, m);
      if (list.length >= 3 && m >= AGENT_AUTHOR) agentCommits += list.length;
    }
    agentShare = agentCommits / commits.length;
  }

  return {
    cMedian: hasC ? quantile(c, 0.5) : null,
    cP75: hasC ? quantile(c, 0.75) : null,
    cP90: hasC ? quantile(c, 0.9) : null,
    cLogit: hasC ? mean(c.map(logit)) : null,
    cOver50: hasC ? over(c, 0.5) : null,
    cOver70: hasC ? over(c, 0.7) : null,
    cOver85: hasC ? over(c, 0.85) : null,
    cTopAuthor: topAuthor,
    cAgentAuthors: agentShare,
    cTrend: hasC ? trend(commits) : null,
    pMedian: hasP ? quantile(p, 0.5) : null,
    pP75: hasP ? quantile(p, 0.75) : null,
    pLogit: hasP ? mean(p.map(logit)) : null,
    pOver50: hasP ? over(p, 0.5) : null,
    pOver70: hasP ? over(p, 0.7) : null,
    pOver85: hasP ? over(p, 0.85) : null,
    pTrend: hasP ? trend(prs) : null,
  };
}
