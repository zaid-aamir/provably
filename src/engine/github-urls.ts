/**
 * github.com link builders. Every evidence item needs one (no claim without a link).
 * File links pin the HEAD sha so they keep pointing at what was scanned.
 */
import type { GitHubUrl } from './types';
import type { RepoRef } from './repo';

const enc = encodeURIComponent;

/** Encode each path segment, keep the slashes: ".github/copilot-instructions.md". */
function encPath(path: string): string {
  return path
    .split('/')
    .filter((p) => p !== '')
    .map(enc)
    .join('/');
}

export function repoUrl(r: RepoRef): GitHubUrl {
  return `https://github.com/${enc(r.owner)}/${enc(r.name)}`;
}

export function commitUrl(r: RepoRef, sha: string): GitHubUrl {
  return `${repoUrl(r)}/commit/${enc(sha)}`;
}

export function prUrl(r: RepoRef, number: number): GitHubUrl {
  return `${repoUrl(r)}/pull/${String(Math.trunc(number))}`;
}

/** A commit inside a PR (works after the branch is deleted, unlike /commit/ for some forks). */
export function prCommitUrl(r: RepoRef, number: number, sha: string): GitHubUrl {
  return `${prUrl(r, number)}/commits/${enc(sha)}`;
}

/** A file at a given commit/ref. */
export function fileUrl(r: RepoRef, ref: string, path: string): GitHubUrl {
  return `${repoUrl(r)}/blob/${enc(ref)}/${encPath(path)}`;
}

/** A folder at a given commit/ref (e.g. ".cursor"). */
export function treeUrl(r: RepoRef, ref: string, path = ''): GitHubUrl {
  const p = encPath(path);
  return `${repoUrl(r)}/tree/${enc(ref)}${p === '' ? '' : `/${p}`}`;
}

/** Default-branch history, e.g. for "latest 500 commits" notes. */
export function commitsUrl(r: RepoRef, branch: string): GitHubUrl {
  return `${repoUrl(r)}/commits/${enc(branch)}`;
}

/** Compare view between two commits (used by patterns such as bursts). */
export function compareUrl(r: RepoRef, base: string, head: string): GitHubUrl {
  return `${repoUrl(r)}/compare/${enc(base)}...${enc(head)}`;
}

/** Type guard for links that come from data rather than these builders. */
export function isGitHubUrl(url: string): url is GitHubUrl {
  return /^https:\/\/github\.com\/[^\s]+$/.test(url);
}
