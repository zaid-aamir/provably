/**
 * Repo input parsing and Provably's own paths. Shared by the web app (home form, report route)
 * and the Worker (/api/scan, /badge). Pure: ES lib only.
 */
import { SCAN_QUERY_PARAM } from './types';

export interface RepoRef {
  owner: string;
  name: string;
}

/**
 * GitHub logins: letters, digits, hyphens, max 39 chars, not starting with a hyphen.
 * Underscores are allowed after the first char for Enterprise Managed Users ("name_corp").
 * Old accounts can contain double or trailing hyphens, so those are allowed too.
 */
const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
/** Repo names: letters, digits, '.', '_', '-', max 100 chars; "." and ".." are not repos. */
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function isValidOwner(owner: string): boolean {
  return OWNER_RE.test(owner);
}

export function isValidRepoName(name: string): boolean {
  return NAME_RE.test(name) && name !== '.' && name !== '..';
}

/**
 * Parse what a visitor pastes into the box. Accepts:
 *   owner/name
 *   github.com/owner/name, www.github.com/owner/name
 *   https://github.com/owner/name(.git)(/tree/main/...)(?query)(#hash), http:// too
 *   git@github.com:owner/name.git, ssh://git@github.com/owner/name.git
 * Returns null for anything else (other hosts, gists, one segment, bad characters).
 * Case is kept as typed; GitHub resolves it and the scan reports the canonical name.
 */
export function parseRepoInput(input: string): RepoRef | null {
  let s = input.trim();
  if (s === '' || s.length > 300 || /\s/.test(s)) return null;

  let isUrl = false;
  const scp = /^git@github\.com:(.+)$/i.exec(s);
  if (scp) {
    s = scp[1] ?? '';
    isUrl = true;
  } else {
    const url = /^(?:(?:https?|ssh|git):\/\/)?(?:[^/@]+@)?(?:www\.)?github\.com(?::\d+)?\/(.*)$/i.exec(s);
    if (url) {
      s = url[1] ?? '';
      isUrl = true;
    } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      return null; // some other host
    }
  }

  s = s.replace(/[?#].*$/, '');
  const parts = s.split('/');
  // A bare "owner/name" must be exactly two segments (plus an optional trailing slash).
  // A URL may continue (/tree/main/src, /pull/12, ...); we only need the first two.
  if (parts[parts.length - 1] === '') parts.pop();
  if (parts.length < 2 || (!isUrl && parts.length !== 2)) return null;

  const owner = parts[0] ?? '';
  let name = parts[1] ?? '';
  if (/\.git$/i.test(name)) name = name.slice(0, -4);
  if (!isValidOwner(owner) || !isValidRepoName(name)) return null;
  return { owner, name };
}

/** "owner/name" */
export function formatRepo(ref: RepoRef): string {
  return `${ref.owner}/${ref.name}`;
}

/** Cache/compare key: GitHub owner and repo names are case-insensitive. */
export function repoKey(ref: RepoRef): string {
  return formatRepo(ref).toLowerCase();
}

/**
 * Top-level path segments the site itself uses. A report lives at /:owner/:repo, so an owner
 * with one of these names (there are real GitHub accounts called "api" and "badge") gets the
 * prefixed path /-/:owner/:repo instead ("-" can never start a GitHub login).
 * Built assets live under /_app/ ("_" can never start a login either).
 */
export const RESERVED_OWNERS: readonly string[] = ['api', 'badge', '-', '_app'];

/** Where built JS/CSS live, as a URL path prefix. Must match vite.config.ts `build.assetsDir`. */
export const ASSETS_DIR = '_app';

/** Provably report page path for a repo, e.g. "/facebook/react". */
export function reportPath(ref: RepoRef): string {
  const path = `/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}`;
  return RESERVED_OWNERS.includes(ref.owner.toLowerCase()) ? `/-${path}` : path;
}

/**
 * Inverse of reportPath for the web router: "/owner/name", "/owner/name/", "/-/owner/name".
 * Extra segments are tolerated (people swap github.com for our host: /owner/name/tree/main).
 */
export function parseReportPath(pathname: string): RepoRef | null {
  let segs = pathname.split('/').filter((p) => p !== '');
  if (segs[0] === '-') segs = segs.slice(1);
  else if (segs[0] !== undefined && RESERVED_OWNERS.includes(segs[0].toLowerCase())) return null;
  if (segs.length < 2) return null;
  let owner: string;
  let name: string;
  try {
    owner = decodeURIComponent(segs[0] ?? '');
    name = decodeURIComponent(segs[1] ?? '');
  } catch {
    return null;
  }
  if (!isValidOwner(owner) || !isValidRepoName(name)) return null;
  return { owner, name };
}

/** Path + query for the scan API, e.g. "/api/scan?repo=facebook%2Freact". */
export function scanApiPath(ref: RepoRef): string {
  return `/api/scan?${SCAN_QUERY_PARAM}=${encodeURIComponent(formatRepo(ref))}`;
}

/** Badge endpoint path (shields.io endpoint JSON), e.g. "/badge/facebook/react". */
export function badgePath(ref: RepoRef): string {
  return `/badge/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}`;
}
