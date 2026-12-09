/**
 * The evidence timeline (round 2): markers drawn on the commits-over-time chart, each a link to
 * GitHub. Kinds:
 *   proof           an item with an AI signature or declaration (blush: "a credit was found")
 *   lead            one of "Where to look" (reads most like an agent, no signature)
 *   config-added    an AI tool config file was added
 *   config-removed  an AI tool config file was deleted
 *   change-point    where the commit messages start to read more like an agent's (from the
 *                   text-model scores; dashed: an estimate, not a record)
 * Pure; capped so the chart stays readable.
 */
import { commitUrl } from './github-urls';
import type { Leads, ScoredCommit } from './leads';
import type { RepoRef } from './repo';
import type { Evidence, GitHubUrl, ScanData } from './types';

export type MarkerKind = 'proof' | 'lead' | 'config-added' | 'config-removed' | 'change-point';

export interface TimelineMarker {
  kind: MarkerKind;
  /** ISO date the marker sits at. */
  date: string;
  url: GitHubUrl;
  /** Plain words for the link ("Commit 1a2b3c4: Add login form, declared AI use"). */
  label: string;
}

export interface ChangePoint {
  date: string;
  sha: string;
  /** Mean text-model score of the commits before and after. */
  before: number;
  after: number;
}

/** Fewest commits on each side of a change point, and the smallest rise that counts. */
export const CHANGE_POINT = { minSide: 15, minRise: 0.15 } as const;
const MAX_PROOF_MARKERS = 60;

/**
 * The split of the dated commits (oldest first) where the mean score rises most, if it rises by
 * CHANGE_POINT.minRise or more with at least minSide commits on each side. Pure.
 */
export function changePoint(scored: readonly ScoredCommit[]): ChangePoint | null {
  const xs = scored.filter((c) => c.date !== '').sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const n = xs.length;
  if (n < CHANGE_POINT.minSide * 2) return null;
  const total = xs.reduce((s, c) => s + c.score, 0);
  let left = 0;
  let best: ChangePoint | null = null;
  let bestRise = CHANGE_POINT.minRise;
  for (let k = 1; k < n; k++) {
    left += xs[k - 1]?.score ?? 0;
    if (k < CHANGE_POINT.minSide || n - k < CHANGE_POINT.minSide) continue;
    const before = left / k;
    const after = (total - left) / (n - k);
    if (after - before >= bestRise) {
      bestRise = after - before;
      const c = xs[k];
      if (c) best = { date: c.date, sha: c.sha, before, after };
    }
  }
  return best;
}

const short = (sha: string) => sha.slice(0, 7);

export function buildTimeline(
  scan: Pick<ScanData, 'repo' | 'configHistory'>,
  evidence: readonly Evidence[],
  leads: Leads,
  cp: ChangePoint | null,
): TimelineMarker[] {
  const ref: RepoRef = { owner: scan.repo.owner, name: scan.repo.name };
  const out: TimelineMarker[] = [];
  // Proof: one marker per commit or PR (the first item found), newest first, capped.
  const seen = new Set<string>();
  for (const e of evidence) {
    if (e.tier === 'C' || !e.date) continue;
    const key = e.subject.type === 'commit' ? `c${e.subject.sha}` : e.subject.type === 'pr' ? `p${String(e.subject.number)}` : `f${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const what = e.subject.type === 'commit' ? `Commit ${short(e.subject.sha)}: ${e.subject.title}` : e.subject.type === 'pr' ? `Pull request #${String(e.subject.number)}: ${e.subject.title}` : e.subject.path;
    out.push({ kind: 'proof', date: e.date, url: e.url, label: `${what} (declared AI use)` });
    if (out.length >= MAX_PROOF_MARKERS) break;
  }
  for (const l of [...leads.commits, ...leads.prs]) {
    if (!l.date) continue;
    const what = l.kind === 'commit' ? `Commit ${short(l.id)}` : `Pull request #${l.id}`;
    out.push({ kind: 'lead', date: l.date, url: l.url, label: `${what}: ${l.title} (reads like an AI agent's, no signature)` });
  }
  for (const h of scan.configHistory ?? []) {
    out.push({ kind: 'config-added', date: h.date, url: commitUrl(ref, h.sha), label: `${h.path} added (AI tool config)` });
    if (h.removed) out.push({ kind: 'config-removed', date: h.removed.date, url: commitUrl(ref, h.removed.sha), label: `${h.path} deleted (AI tool config)` });
  }
  if (cp) {
    out.push({
      kind: 'change-point',
      date: cp.date,
      url: commitUrl(ref, cp.sha),
      label: `From commit ${short(cp.sha)} on, messages read more like an AI agent's (average score ${String(Math.round(cp.before * 100))}% before, ${String(Math.round(cp.after * 100))}% after)`,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
