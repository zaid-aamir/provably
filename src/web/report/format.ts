/**
 * Formatting and wording helpers for the report. All wording follows CLAUDE.md:
 * "X% declared AI use", always say what the % is of and the sample size,
 * never imply the rest is anyone's own work.
 */
import type { EvidenceKind, EvidenceSource, Headline, ScanWarningCode, Tier } from '../../engine/types';
import { DECLARED_TOOL } from '../../engine/types';

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  timeZoneName: 'short',
});
const numFmt = new Intl.NumberFormat('en-US');

/** "1 Oct 2026" (UTC). Returns the input unchanged if it is not a date. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateTimeFmt.format(d);
}

export function formatNumber(n: number): string {
  return numFmt.format(n);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export type HeadlineKind = 'commits' | 'prs';

/**
 * The big figure and the words after it:
 *   { figure: "50%",          rest: "declared AI use" }
 *   { figure: "Under 1%",     rest: "declared AI use" }   (some found, floor is 0)
 *   { figure: "None",         rest: "declared AI use found" }
 *   { figure: "No data",      rest: "" }                  (empty sample)
 */
export function headlineFigure(h: Headline): { figure: string; rest: string } {
  if (h.percentFloor === null) return { figure: 'No data', rest: '' };
  if (h.declared === 0) return { figure: 'None', rest: 'declared AI use found' };
  if (h.percentFloor === 0) return { figure: 'Under 1%', rest: 'declared AI use' };
  return { figure: `${h.percentFloor}%`, rest: 'declared AI use' };
}

/** What the % is OF, in words: "commits", "merged pull requests". */
export function unitLabel(kind: HeadlineKind, n: number): string {
  if (kind === 'commits') return n === 1 ? 'commit' : 'commits';
  return n === 1 ? 'merged pull request' : 'merged pull requests';
}

/**
 * One sentence under the figure, e.g.
 * "3 of the latest 6 commits on main carry declared AI use."
 */
export function headlineSentence(kind: HeadlineKind, h: Headline, branch: string | null): string {
  if (h.sampleSize === 0) {
    return kind === 'commits'
      ? 'There were no commits to check.'
      : 'There were no merged pull requests to check.';
  }
  const where =
    kind === 'commits'
      ? `${h.sampleSize === 1 ? 'commit' : 'commits'}${branch ? ` on ${branch}` : ''}`
      : `${unitLabel('prs', h.sampleSize)}${branch ? ` into ${branch}` : ''} (by creation date)`;
  const sample = h.truncated
    ? `the latest ${formatNumber(h.sampleSize)} ${where}`
    : h.sampleSize === 1
      ? `the only ${where}`
      : `all ${formatNumber(h.sampleSize)} ${where}`;
  if (h.declared === 0) return `No declared AI use was found in ${sample}.`;
  const verb = h.declared === 1 ? 'carries' : 'carry';
  return `${formatNumber(h.declared)} of ${sample} ${verb} declared AI use.`;
}

/** "Covers 1 Oct 2026 to 30 Nov 2026." (commits: commit dates; PRs: merge dates). */
export function spanSentence(kind: HeadlineKind, h: Headline): string | null {
  if (!h.span.oldest || !h.span.newest) return null;
  const what = kind === 'commits' ? 'Commit dates' : 'Merge dates';
  const a = formatDate(h.span.oldest);
  const b = formatDate(h.span.newest);
  return a === b ? `${what}: ${a}.` : `${what}: ${a} to ${b}.`;
}

/* ---------- the summary card and the page head (short forms of the sentences above) ---------- */

const dayMonthFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * How long ago something happened, in words: "just now", "5 minutes ago", "1 hour ago",
 * "2 hours ago", "3 days ago". Rounded down. A time in the future (clocks differ) is "just now".
 * Returns "" if `iso` is not a date.
 */
export function timeAgo(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor((nowMs - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  return `${plural(Math.floor(hours / 24), 'day')} ago`;
}

/**
 * A range of dates (UTC), as short as it can be said:
 *   "4 Nov – 3 Dec 2026"       both in the same year: the first year is dropped
 *   "29 Dec 2025 – 3 Dec 2026"
 *   "3 Dec 2026"               both on the same day
 * null if either date is missing or is not a date.
 */
export function formatDateRange(oldest: string | null | undefined, newest: string | null | undefined): string | null {
  if (!oldest || !newest) return null;
  const a = new Date(oldest);
  const b = new Date(newest);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  const to = dateFmt.format(b);
  const fromFull = dateFmt.format(a);
  if (fromFull === to) return to;
  const from = a.getUTCFullYear() === b.getUTCFullYear() ? dayMonthFmt.format(a) : fromFull;
  return `${from} – ${to}`;
}

/** The dates a headline's sample covers, e.g. "4 Nov – 3 Dec 2026"; null for an empty sample. */
export function spanRange(h: Headline): string | null {
  return formatDateRange(h.span.oldest, h.span.newest);
}

/**
 * How many of the sample carry declared AI use, without the unit (the line above it names it):
 *   "62 of the latest 200"   only the latest were checked
 *   "3 of all 6"             everything was checked
 *   "1 of the only one"      a sample of one
 */
export function sampleText(h: Headline): string {
  const sample = h.truncated
    ? `the latest ${formatNumber(h.sampleSize)}`
    : h.sampleSize === 1
      ? 'the only one'
      : `all ${formatNumber(h.sampleSize)}`;
  return `${formatNumber(h.declared)} of ${sample}`;
}

/**
 * The line under the big figure, which says what the figure is a % of:
 *   "declared AI use in merged pull requests"   under "31%" and "Under 1%"
 *   "declared AI use found in commits"          under "None"
 *   "There were no commits to check."           under "No data"
 */
export function readingSentence(kind: HeadlineKind, h: Headline): string {
  const unit = kind === 'commits' ? 'commits' : 'merged pull requests';
  if (h.sampleSize === 0 || h.percentFloor === null) return `There were no ${unit} to check.`;
  return h.declared === 0 ? `declared AI use found in ${unit}` : `declared AI use in ${unit}`;
}

/** "The repo has 12,345 commits in total; older ones were not checked." */
export function totalSentence(kind: HeadlineKind, h: Headline): string {
  const unit = kind === 'commits' ? 'commits' : 'merged pull requests';
  if (h.total === null) {
    return h.truncated
      ? `GitHub could not say how many ${unit} the repo has in total. Older ${unit} were not checked.`
      : `GitHub could not say how many ${unit} the repo has in total.`;
  }
  if (h.truncated) {
    return `The repo has ${formatNumber(h.total)} ${unit} in total. Only the latest ${formatNumber(h.sampleSize)} were checked, so older ones are not part of this number.`;
  }
  return `The repo has ${formatNumber(h.total)} ${unit} in total; all of them were checked.`;
}

export const TIER_LABEL: Record<Tier, string> = {
  A: "Tier A: the tool's own signature",
  B: 'Tier B: a person declared it',
  C: 'Tier C: an internal agent',
};

export const TIER_SHORT: Record<Tier, string> = { A: 'Tier A', B: 'Tier B', C: 'Tier C' };

export const KIND_LABEL: Record<EvidenceKind, string> = {
  'co-author-trailer': 'AI co-author line',
  'commit-author': 'AI commit author',
  'commit-committer': 'AI committer',
  'generated-footer': '"Generated with" footer',
  'session-link': 'AI agent session link',
  'pr-author': 'Pull request opened by an AI agent',
  'config-file': 'AI tool config file',
  'config-removed': 'AI tool config file, later deleted',
  'config-ignored': 'AI tool files kept out of git (.gitignore)',
  declaration: 'Declaration of AI use',
  disclosure: 'AI help disclosed (how much is not said)',
  'unverified-agent': 'Possible internal agent',
};

export const SOURCE_LABEL: Record<EvidenceSource, string> = {
  commit: 'Commit on the default branch',
  'merge-commit': 'Merge commit (older than the commits checked)',
  'pr-author': 'Pull request author',
  'pr-description': 'Pull request description',
  'pr-commit': 'Commit inside a pull request',
  'repo-file': 'File in the repo',
};

export function toolLabel(tool: string): string {
  return tool === DECLARED_TOOL ? 'Not named (declared by a person)' : tool;
}

/** Text for each ScanWarningCode (the UI must show a note for each). */
export const WARNING_TEXT: Record<ScanWarningCode, string> = {
  prs_unavailable:
    'GitHub did not return the list of merged pull requests, so the pull request number and SquashTrace are missing or incomplete.',
  pr_commits_partial:
    "Some pull requests' own commits could not be fetched, so SquashTrace may have missed declarations inside them.",
  root_commit_unavailable:
    'The first commit of the repo could not be fetched, so patterns about it (such as a very large first commit) are not shown.',
  files_unavailable: 'The files in the repo root could not be listed, so AI tool config files may be missing.',
  commits_partial: 'Some pages of commits could not be fetched, so fewer commits were checked than usual.',
  stats_unavailable: 'GitHub could not count lines changed per commit, so size-based patterns are not shown.',
  size_capped: 'This repo returned a lot of data, so some of it was left out to keep the scan fast.',
  total_unknown: 'GitHub could not count the full history in time, so the total number of commits is unknown.',
};

export function warningText(code: string): string {
  return (WARNING_TEXT as Record<string, string | undefined>)[code] ?? `Part of the data is incomplete (${code}).`;
}
