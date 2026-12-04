/**
 * How a PR reached the default branch. Shared contract for SquashTrace and crediting
 * (Evidence.squashTrace, Evidence.counts in ./types): both MUST use this one test.
 * Pure: ES lib only.
 */
import type { PullRequestNode } from './types';

/**
 * squash  = one new commit on the branch that stands for the whole PR.
 * merge   = a true merge commit (2+ parents); the PR's own commits are on the branch as-is.
 * rebase  = the PR's commits were copied onto the branch; mergeCommit is only the LAST copy.
 * unknown = cannot tell (null mergeCommit, root commit, or 1 parent with no squash marker and
 *           an unknown commit count). Treat conservatively: no credit, no SquashTrace.
 */
export type MergeStyle = 'squash' | 'merge' | 'rebase' | 'unknown';

/** True if the message's first line ends with GitHub's squash marker "(#<number>)". */
export function hasSquashMarker(message: string, number: number): boolean {
  const firstLine = message.split('\n', 1)[0] ?? '';
  return new RegExp(`\\(#${String(Math.trunc(number))}\\)\\s*$`).test(firstLine);
}

/**
 * Classify a merged PR.
 * @param ownCommitCount the PR's total own commits (`prCommits[].commits.totalCount`), or null
 *   when its own commits were not fetched.
 */
export function classifyMerge(pr: PullRequestNode, ownCommitCount: number | null): MergeStyle {
  const mc = pr.mergeCommit;
  if (mc === null) return 'unknown';
  const parents = mc.parents.totalCount;
  if (parents >= 2) return 'merge';
  if (parents !== 1) return 'unknown';
  if (hasSquashMarker(mc.message, pr.number) || ownCommitCount === 1) return 'squash';
  if (ownCommitCount !== null && ownCommitCount > 1) return 'rebase';
  return 'unknown';
}
