/**
 * Provably's shared contracts. Every lane (Worker, engine, web, scripts) imports these.
 *
 *   GitHub GraphQL --(Worker: fetch + splice bytes, no parsing)--> ScanData --(engine in browser)--> Report
 *
 * ScanData  = what GET /api/scan returns: slimmed GitHub data, no conclusions.
 * Report    = what analyze(scan) returns: evidence, headline numbers, patterns. Pure data.
 * ApiError  = every non-2xx JSON body from /api/*.
 *
 * Read the "WHY" notes before changing a shape: several look odd on purpose.
 */
import type { Estimate } from './estimate';
import type { Leads } from './leads';
import type { TimelineMarker } from './timeline';

/* ========================================================================================
 * Caps and budget (CLAUDE.md: free plan = 50 subrequests and 10 ms CPU per Worker request)
 * ====================================================================================== */

/**
 * Hard caps for one scan. Call budget for the worst case (big repo, 200 merged PRs):
 *   1 meta (+1 retry without history.totalCount if that times out)
 *   + 5 commit pages (+1 retry without stats for a small repo's page that errors)
 *   + 2 PR list pages + 1 root commit stats + 2 config-file history calls
 *   + ceil(200 / prCommitsBatch) = 20 batches of PR own commits   =>  31 calls (33 with retries) <= 40.
 * The Worker must stop at githubCalls even if a future change adds calls (set limits.hit.budget).
 */
export const SCAN_CAPS = {
  /** Latest default-branch commits scanned (5 pages of 100). */
  commits: 500,
  /** Latest merged PRs into the default branch, newest CREATED first (2 pages of 100). */
  prs: 200,
  /**
   * Own commits fetched per PR (PR branch commits, for SquashTrace). Oldest-first, first N.
   * WHY 50, not 100: 200 PRs x 100 commits with full messages could reach tens of MB. PRs with
   * more than 50 commits are rare; capped PRs are listed in limits.hit.commitsPerPr.
   */
  commitsPerPr: 50,
  /** PRs per `nodes(ids: [...])` call when fetching PR own commits. */
  prCommitsBatch: 10,
  /** AI config files whose first-added date is looked up (2 calls for all of them). */
  configHistory: 6,
  /** GitHub page size for history and PR lists (GraphQL maximum). */
  pageSize: 100,
  /** Never use more GitHub calls than this for one scan (Cloudflare allows 50 subrequests). */
  githubCalls: 40,
  /**
   * Byte budget for one ScanData body (UTF-8). WHY: PR bodies can be 65,536 chars each and
   * KV values max out at 25 MiB; big bodies also cost CPU to move around. The Worker adds pages
   * in this order: commits, PR list pages, PR own-commit batches (squash/rebase-style PRs first,
   * true-merge PRs last, since their commits are on the branch anyway). When the next page would
   * push the body past maxBytes it stops adding pages, sets limits.hit.size and the
   * `size_capped` warning. It never cuts inside a page (it has not parsed it, and AI footers sit
   * at the END of PR bodies).
   */
  maxBytes: 8_000_000,
  /**
   * Repos with at most this many commits get additions/deletions/changedFiles on every commit
   * (one page, cheap enough). Bigger repos (or an unknown total) get them only on the root commit.
   */
  smallRepoCommits: 100,
} as const;

/** Bump when ScanData changes shape. Cached KV entries with another version are ignored. */
export const SCAN_SCHEMA_VERSION = 1;
/** Bump when Report changes shape. */
export const REPORT_SCHEMA_VERSION = 2;

/* ========================================================================================
 * ScanData: GET /api/scan?repo=owner/name  ->  200 application/json
 * ======================================================================================== */

/**
 * WHY the shapes mirror GitHub GraphQL nodes (sha: oid, nested author { user { login } }, ...):
 * JSON.parse + JSON.stringify of a 1-2 MB scan would blow the Worker's 10 ms CPU limit.
 * So the GraphQL queries alias fields to exactly these names, and the Worker splices the raw
 * bytes of each page's `"nodes":[ ... ]` straight into the response body without parsing it.
 *
 * Which parts are spliced and which are parsed:
 *  - SPLICED (raw GraphQL text): `commits`, `rootCommit`, `prs`, `prCommits`. Their field names
 *    AND nesting must be producible by a GraphQL query with aliases. No renaming or flattening
 *    that GraphQL cannot express. Keep nested shapes as GitHub returns them.
 *  - BUILT from small parsed responses (free to reshape): `requested`, `schemaVersion`,
 *    `fetchedAt`, `repo` (RepoInfo flattens owner.login, defaultBranchRef.name, target.oid, ...),
 *    `rootFiles`, `githubDir`, `limits`. `repo.totalMergedPrs` is read with a small regex from
 *    the head of PR page 1 (the query asks for `totalCount` before `pageInfo` and `nodes`).
 *
 * Splicing rules (Worker):
 *  - Work on BYTES, not strings: decode only the first few hundred bytes of a page to find
 *    `"nodes":[` and the cursor, check the page ends with the expected closing brackets, then
 *    `subarray` the bytes. Encode the final body once and give the same ArrayBuffer to both the
 *    Response and KV.put. A cache hit reads KV as a stream and prepends the `requested` prefix
 *    as bytes.
 *  - Field ORDER matters for the small regexes: each array's node type starts with a unique key
 *    (commits: "sha", PRs: "prId", PR commit groups: "number") so nodes can be split/counted on
 *    text, and `pageInfo` is requested BEFORE `nodes` so cursors can be read from the start of a
 *    page. A JSON string can never contain an unescaped `"`, so a pattern like `{"prId":"` cannot
 *    match inside a commit message or PR body.
 *  - When a page is not in the expected form (an `errors` key, null nodes, unexpected ending),
 *    the Worker falls back to JSON.parse for that page only and re-serialises clean nodes.
 *  - Arrays never contain null: the Worker drops null nodes (fallback path). The engine may
 *    still skip nulls defensively.
 *  - Query values (owner, name, baseRefName, cursors, ids) are always passed as GraphQL
 *    VARIABLES, never interpolated into the query text: a branch name may legally contain `"`.
 * Open string unions (`... | (string & {})`) keep JSON fixtures assignable and tolerate
 * values GitHub adds later; the engine must handle unknown values conservatively.
 */
export interface ScanData {
  /**
   * The repo the visitor asked for, as `formatRepo(parseRepoInput(query))`: NEVER the raw query
   * parameter. It is spliced into JSON text, and parseRepoInput's output can only contain
   * [A-Za-z0-9._-] and one '/', so it needs no escaping. Keeps the visitor's spelling (an old
   * name before a rename, other letter case). Always the FIRST key: the Worker caches the body
   * WITHOUT it and prepends `{"requested":"...",` per request, so a cache hit never shows
   * another visitor's spelling. Compare with repo.nameWithOwner to detect renames.
   */
  requested: string;
  schemaVersion: number;
  /** ISO time the GitHub data was fetched (not the time it was served from cache). */
  fetchedAt: string;
  repo: RepoInfo;
  /** Entries of the repo root at HEAD (CLAUDE.md, AGENTS.md, .cursor/, .cursorrules, ...). */
  rootFiles: TreeEntry[];
  /** Entries of `.github/` at HEAD (for copilot-instructions.md). Empty if absent. */
  githubDir: TreeEntry[];
  /**
   * When each AI config file found at HEAD was first added to the default branch (its oldest
   * commit touching that path): the "AI adoption date". At most SCAN_CAPS.configHistory files,
   * 2 GitHub calls. Absent in scans made before December 2026; null if it could not be fetched.
   */
  configHistory?: ConfigHistoryEntry[] | null;
  /**
   * .gitignore lines at HEAD that hide AI tool files (".claude/", "CLAUDE.md", ".cursor/", ...), at
   * most 20: the repo uses an AI tool but keeps its config out of git. Absent in older scans.
   */
  gitignoreAi?: string[];
  /** Latest default-branch commits, newest first, at most SCAN_CAPS.commits. */
  commits: CommitNode[];
  /**
   * The oldest commit of the default branch (no parents), with size stats, for the
   * "large first commit" / "single drop" patterns. null if it could not be fetched (warning
   * `root_commit_unavailable`; e.g. its stats timed out, or the total is unknown so its cursor
   * cannot be computed). May also appear in `commits` when the whole history fits in the sample.
   */
  rootCommit: CommitWithStats | null;
  /**
   * Latest merged PRs whose base is the default branch, newest CREATED first (not merge
   * order: GitHub cannot order by merge time). The UI says "latest N merged PRs (by creation
   * date)"; anything that needs merge order must sort by mergedAt itself.
   */
  prs: PullRequestNode[];
  /**
   * Each PR's own (branch) commits, fetched separately with `nodes(ids: [...])` in batches.
   * WHY separate from `prs`: they come from different GraphQL calls, and splicing must not
   * nest one response inside another. Keyed by PR number. A PR missing here was not fetched
   * (budget/size/timeout; see limits); a PR present with an empty nodes list has no commits.
   */
  prCommits: PrCommitsNode[];
  limits: ScanLimits;
  /**
   * Where the merged-PR list stops (the last PR page's endCursor) when more PRs exist, so a
   * deeper scan can read on from there. Absent in older scans (deeper scans then read only commits).
   */
  prsCursor?: string | null;
  /**
   * Set by the BROWSER after a deeper scan (never by the Worker): which depth was asked for, how
   * many history parts arrived and why it stopped early. Absent = a standard scan.
   */
  depth?: ScanDepthInfo;
  /**
   * Set by the BROWSER when the code check ran: style measurements of sampled commit diffs
   * (src/engine/code-style.ts). The diffs themselves are not kept. Absent/null = not run.
   */
  codeSamples?: CodeSample[] | null;
}

/* ========================================================================================
 * Scan depth (paged scanning) and the code check
 * ======================================================================================== */

export type ScanDepth = 'standard' | 'deep' | 'max';

/**
 * Part 0 is the normal scan (GET /api/scan). Each further part (GET /api/scan/more) reads the
 * next MORE_CAPS.commitPages x 100 older commits and, while `prs` is not reached, the next
 * MORE_CAPS.prPages x 100 merged PRs with their own commits: one Pages Function request each,
 * every one inside the 40-call budget. The browser asks for the parts one after another.
 */
export const SCAN_DEPTHS: Readonly<Record<ScanDepth, { parts: number; commits: number; prs: number; label: string; weight: number }>> = {
  standard: { parts: 1, commits: 500, prs: 200, label: 'Standard', weight: 1 },
  deep: { parts: 4, commits: 2000, prs: 600, label: 'Deep', weight: 4 },
  max: { parts: 10, commits: 5000, prs: 1000, label: 'Max', weight: 10 },
};

export const MORE_CAPS = {
  /** Commit pages (of 100) per history part, fetched in parallel with computed cursors. */
  commitPages: 5,
  /** Merged-PR pages (of 100) per history part, chained from the previous part's cursor. */
  prPages: 2,
  /** Highest part number accepted. */
  maxPart: 9,
  /**
   * Stop deeper scans when the token has fewer GraphQL points left than this, so ordinary
   * scans keep working ("token_low"; the browser keeps the standard scan and says so).
   */
  tokenReserve: 1500,
} as const;

/** Query parameters of GET /api/scan/more and GET /api/code. */
export const MORE_PARAMS = { repo: 'repo', head: 'head', branch: 'branch', part: 'part', prs: 'prs', shas: 'shas' } as const;

/** prs=none: this part reads no PRs. */
export const NO_PRS = 'none';

/** GET /api/scan/more: one history part. Commit/PR nodes have the same shape as in ScanData. */
export interface ScanPart {
  part: number;
  commits: CommitNode[];
  prs: PullRequestNode[];
  prCommits: PrCommitsNode[];
  /** More commits exist after this part's last page. */
  commitsMore: boolean;
  /** Cursor for the next part's PR pages (null: no more merged PRs, or none were asked for). */
  prsCursor: string | null;
  /** GitHub calls and points this part used, and the token's points left (null: unknown). */
  calls: number;
  points: number | null;
  remaining: number | null;
}

export interface ScanDepthInfo {
  name: ScanDepth;
  /** Parts wanted for this depth and parts received (part 0 included). */
  partsWanted: number;
  partsDone: number;
  /** Why fewer parts arrived: null = all arrived or the history ended. */
  stopped: null | 'token_low' | 'rate_limited' | 'error';
  /** GitHub points the deeper parts used (part 0 not included), when known. */
  points: number | null;
  /**
   * Commits and merged PRs the standard scan (part 0) read. The estimate scores only these, the
   * newest ones, at every depth; older parts feed the proof lists. Missing = SCAN_CAPS.
   */
  base?: { commits: number; prs: number };
}

/** GET /api/code: sampled commit diffs as plain text, each block led by "${CODE_DIFF_MARK} <sha>
". */
export const CODE_DIFF_MARK = '@@@provably-diff';
export const CODE_CAPS = {
  /** Commits sampled for the code check (the research suggests 10-20). */
  samples: 12,
  /** Bytes kept of each diff (the rest is cut; style is measured on what is kept). */
  diffBytes: 120_000,
} as const;

/** Style measurements of one sampled diff (added lines of code files only). */
export interface CodeSample {
  sha: string;
  /** Authored date (ISO). */
  date: string;
  /** Code lines added (after skipping tests, lockfiles, generated and vendored files). */
  lines: number;
  /** Comment lines / all added lines. */
  commentRatio: number;
  /** Mean length of non-blank added lines. */
  lineLength: number;
  /** if/else/switch/case/ternary/&&/|| per added line. */
  conditionals: number;
  /** Broad except/catch per 100 added lines. */
  broadCatch: number;
  /** Mean identifier length. */
  identLength: number;
  /** Placeholder comments in the added code ("// Add your logic here"); absent in older scans. */
  placeholders?: number;
}

export interface RepoInfo {
  /** Canonical owner login (after renames/transfers), e.g. "facebook". */
  owner: string;
  /** Canonical repo name, e.g. "react". */
  name: string;
  /** Canonical "owner/name". Cache keys and report URLs use this. */
  nameWithOwner: string;
  /** Default branch name, e.g. "main". null only for an empty repo. */
  defaultBranch: string | null;
  /** Commit sha at the tip of the default branch (compared with the cached scan's headSha). */
  headSha: string | null;
  /**
   * Total commits reachable from HEAD (GitHub history.totalCount). null when GitHub could not
   * count it in time (very large histories): the Worker then retries the meta query without
   * it and adds the `total_unknown` warning.
   */
  totalCommits: number | null;
  /**
   * Total merged PRs into the default branch (pullRequests(states: MERGED, baseRefName).totalCount).
   * null when the PR list could not be fetched (warning `prs_unavailable`).
   */
  totalMergedPrs: number | null;
  /** Empty repos are answered with ApiError "empty_repo"; this is here for completeness. */
  isEmpty: boolean;
  isFork: boolean;
  isArchived: boolean;
  /** "owner/name" of the template this repo was generated from (GitHub's "Use this template"), or null. */
  templateRepository?: string | null;
  createdAt: string;
  /** Last push to any branch. */
  pushedAt: string | null;
  /**
   * Present if `refs/notes/ai` (Git AI notes) exists: the notes commit sha.
   * Reserved for line-level attribution later; currently only shown as a repo-level note.
   */
  aiNotesRef?: { sha: string } | null;
}

/** The first commit that added an AI config file. */
export interface ConfigHistoryEntry {
  /** Path from the repo root, as in CONFIG_FILE_RULES ("CLAUDE.md", ".cursor", ...). */
  path: string;
  sha: string;
  /** ISO committed date of that first commit. */
  date: string;
  /** Not at HEAD any more: the commit that deleted it (newest commit touching the path). */
  removed?: { sha: string; date: string };
}

/** A git tree entry from `object(expression: "HEAD:")` / `"HEAD:.github"`. */
export interface TreeEntry {
  name: string;
  /** "blob" (file, also symlinks), "tree" (folder), "commit" (submodule). */
  type: 'blob' | 'tree' | 'commit' | (string & {});
}

/** A git actor as GitHub stores it on a commit. `user` is the linked GitHub account, if any. */
export interface GitActor {
  name: string | null;
  /**
   * Raw email from the commit. The engine matches AI identities against it but MUST NOT
   * copy a human email into the Report (only the AI identity that matched may appear).
   */
  email: string | null;
  /**
   * Linked GitHub *User*. GitHub returns null for bots (e.g. claude[bot] commits) and for
   * emails not linked to an account. Bot identities are recognised by name/email instead.
   */
  user: { login: string } | null;
}

/**
 * Commit node: `history(first: 100) { pageInfo {...} nodes { sha: oid message ... } }`.
 * `sha` is first so the Worker can split nodes on `{"sha":"`.
 */
export interface CommitNode {
  sha: string;
  /** Full message (headline + body, trailers included). */
  message: string;
  authoredDate: string;
  committedDate: string;
  author: GitActor | null;
  committer: GitActor | null;
  /** 0 = root commit, 1 = normal/squash/rebased commit, 2+ = true merge commit. */
  parents: { totalCount: number };
  /**
   * Size stats are expensive for GitHub to compute, so they are only fetched for the root
   * commit (always) and for every commit in small repos (<= SCAN_CAPS.smallRepoCommits).
   * additions/deletions are `Int!` in GitHub's schema: if GitHub times out computing them, the
   * error nulls the whole commit node. So a stats-bearing history page that comes back with
   * errors is fetched AGAIN without stats (one extra call, inside the budget) and the scan gets
   * the `stats_unavailable` warning, rather than silently dropping commits.
   */
  additions?: number;
  deletions?: number;
  /**
   * Queried as `changedFiles: changedFilesIfAvailable` (Commit.changedFiles is deprecated).
   * GitHub returns null when it cannot count them (e.g. huge commits); the Worker splices raw
   * text, so null stays null.
   */
  changedFiles?: number | null;
}

/** The root commit carries size stats (changedFiles may still be null, see CommitNode). */
export interface CommitWithStats extends CommitNode {
  additions: number;
  deletions: number;
  changedFiles: number | null;
}

/**
 * A GitHub actor on a PR (`author { __typename login }`).
 * WHY __typename: GraphQL returns bot logins WITHOUT the "[bot]" suffix ("claude",
 * "devin-ai-integration", "dependabot") with __typename "Bot". A human can register the
 * username "claude"; only __typename tells them apart. The engine treats
 * `{__typename: "Bot", login: "claude"}` like "claude[bot]", and must never match a bot
 * identity on a `User` login. The Copilot coding agent's PRs are expected to show
 * `{__typename: "Bot", login: "Copilot"}` (REST: "Copilot", type "Bot"); the detector port must
 * match that Bot-only (not just "copilot-swe-agent"). Confirm real logins with a saved fixture
 * from scripts/ once a token exists.
 */
export interface Actor {
  __typename: 'User' | 'Bot' | 'Organization' | 'Mannequin' | 'EnterpriseUserAccount' | (string & {});
  login: string;
}

/**
 * Merged PR node: `pullRequests(states: MERGED, baseRefName: $branch,
 * orderBy: {field: CREATED_AT, direction: DESC}, first: 100) { totalCount pageInfo {...} nodes {...} }`.
 * (GitHub cannot order by merge time; CREATED_AT is stable, UPDATED_AT is not.)
 * `prId` (aliased `id`) is first: it is the split key AND the id used for the PR own-commits
 * `nodes(ids: [...])` calls.
 */
export interface PullRequestNode {
  /** GraphQL node id, e.g. "PR_kwDO...". */
  prId: string;
  number: number;
  title: string;
  /** PR description (markdown). May be empty. Review-bot blocks are stripped by the engine. */
  body: string;
  createdAt: string;
  mergedAt: string;
  /** Source branch name; agent-named branches (claude/..., copilot/..., codex/...) are a Pattern only. */
  headRefName: string;
  /** null for deleted ("ghost") accounts. */
  author: Actor | null;
  /**
   * The commit GitHub created on the base branch when merging (squash commit, merge commit, or
   * the LAST rebased commit). Fetched in full (no stats) so SquashTrace works even when that
   * commit is older than the 500-commit sample. See classifyMerge() in ./merge-style for how
   * the merge style is decided. null if GitHub no longer has it (rare).
   */
  mergeCommit: CommitNode | null;
}

/** A PR own commit as nested in GraphQL: `commits(first: N) { nodes { commit { ... } } }`. */
export interface PrCommitEdge {
  commit: CommitNode;
}

/** One entry per PR from the `nodes(ids: [...]) { ... on PullRequest { number commits {...} } }` calls. */
export interface PrCommitsNode {
  /** PR number; first key so nodes split on `{"number":`. */
  number: number;
  commits: {
    /** All commits on the PR; > nodes.length when capped at SCAN_CAPS.commitsPerPr. */
    totalCount: number;
    nodes: PrCommitEdge[];
  };
}

/** Machine-readable reasons a scan is partial. The UI must show a note for each. */
export type ScanWarningCode =
  /** PR list could not be fetched (prs is empty or short). */
  | 'prs_unavailable'
  /** Some PRs' own commits are missing from prCommits. */
  | 'pr_commits_partial'
  /** rootCommit is null although the repo has commits. */
  | 'root_commit_unavailable'
  /** rootFiles/githubDir could not be listed. */
  | 'files_unavailable'
  /** Some commit pages were not fetched (commits shorter than the cap). */
  | 'commits_partial'
  /** A small repo's stats-bearing history page errored and was re-fetched without stats. */
  | 'stats_unavailable'
  /** Pages were left out to stay under SCAN_CAPS.maxBytes (see limits.hit.size). */
  | 'size_capped'
  /** GitHub could not count the whole history in time: repo.totalCommits is null. */
  | 'total_unknown';

export interface ScanLimits {
  /** The caps in force for this scan (copied from SCAN_CAPS so old cached scans stay readable). */
  caps: {
    commits: number;
    prs: number;
    commitsPerPr: number;
    githubCalls: number;
    maxBytes: number;
  };
  /** Which caps were hit. "Hit" = there was more data than we fetched. */
  hit: {
    /** More default-branch commits exist than sampled (last page's pageInfo.hasNextPage). */
    commits: boolean;
    /** More merged PRs exist than sampled (PR list pageInfo.hasNextPage). */
    prs: boolean;
    /** PR numbers whose commits.totalCount > commits fetched. */
    commitsPerPr: number[];
    /** The call budget ran out before everything planned was fetched. */
    budget: boolean;
    /** Pages were left out to stay under caps.maxBytes. */
    size: boolean;
  };
  /** GitHub API calls this scan used (<= caps.githubCalls). */
  githubCalls: number;
  /** About how many GraphQL points the calls cost, and the token's points left after them (absent in old scans). */
  points?: number | null;
  remaining?: number | null;
  /** Partial-data reasons; empty when the scan is complete within its caps. */
  warnings: Array<ScanWarningCode | (string & {})>;
}

/* ========================================================================================
 * API: routes, headers, errors (src/worker serves these; src/web consumes them)
 * ======================================================================================== */

/** Query parameter for GET /api/scan, value "owner/name". Use scanApiPath() from ./repo. */
export const SCAN_QUERY_PARAM = 'repo';

/**
 * Response headers on GET /api/scan. "Cached" lives in a header, not in ScanData, because the
 * Worker returns cached KV bytes as-is (no parsing), and the body must be identical for hits
 * and misses.
 */
export const API_HEADERS = {
  /** A CacheStatus value. */
  cache: 'X-Provably-Cache',
} as const;

/**
 * hit = served from KV; miss = freshly fetched and stored; bypass = freshly fetched but NOT
 * stored (body above the Worker's cache size limit, or KV failed). The UI may say "this large
 * repo is scanned fresh each time".
 */
export type CacheStatus = 'hit' | 'miss' | 'bypass';

export type ApiErrorCode =
  /** 400: the repo input is not "owner/name" or a github.com repo URL. */
  | 'invalid_input'
  /**
   * 404: GitHub says the repo does not exist. GitHub returns the SAME answer for private repos
   * we cannot see, so the message must say "not found or private", never just "not found".
   * The Worker must also answer this for a repo GitHub reports as private (if the server
   * token can see it): Provably only reports on public repos.
   */
  | 'not_found_or_private'
  /** 422: the repo exists but has no commits. */
  | 'empty_repo'
  /** 503: our GitHub token's rate limit is used up; retryAfterSeconds = until GitHub's reset. */
  | 'github_rate_limited'
  /** 429: this visitor is scanning too often (Provably's own abuse limit). */
  | 'rate_limited'
  /** 502: GitHub answered with an error we could not use. */
  | 'upstream_error'
  /** 504: GitHub took too long. */
  | 'upstream_timeout'
  /** 503: the server has no GITHUB_TOKEN set (owner setup not finished; see docs/OWNER-SETUP.md). */
  | 'server_not_configured'
  /** 404: unknown /api or /badge path. (Other unknown paths get the site's index.html.) */
  | 'unknown_route'
  /** 405: wrong HTTP method. */
  | 'method_not_allowed'
  /** 501: endpoint exists but is not built yet. */
  | 'not_implemented'
  /** 503: a deeper scan was refused to keep our GitHub token's points for ordinary scans. */
  | 'token_low'
  /** 500: a bug on our side. */
  | 'internal_error';

/** HTTP status for each error code. */
export const API_ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  invalid_input: 400,
  not_found_or_private: 404,
  empty_repo: 422,
  github_rate_limited: 503,
  rate_limited: 429,
  upstream_error: 502,
  upstream_timeout: 504,
  server_not_configured: 503,
  unknown_route: 404,
  method_not_allowed: 405,
  not_implemented: 501,
  token_low: 503,
  internal_error: 500,
};

/** Every non-2xx JSON body from /api/* (and JSON errors from /badge/*). */
export interface ApiError {
  error: {
    code: ApiErrorCode;
    /** Plain-language message safe to show to visitors. Never contains secrets or tokens. */
    message: string;
    /** Set for rate limits (also sent as a Retry-After header). */
    retryAfterSeconds?: number;
  };
}

/**
 * shields.io "endpoint" badge JSON (https://shields.io/badges/endpoint-badge), served by
 * GET /badge/:owner/:repo, e.g. {schemaVersion: 1, label: "provably", message: "AI likelihood 72%"}.
 *
 * DECISION (badge, revised in round 2): the badge shows the AI likelihood ("AI likelihood 72%").
 *  - The likelihood is computed by the Worker from a scan it fetched and cached itself, never from
 *    anything a client sends (a browser-posted result could be faked).
 *  - CPU: analyze() runs in the Worker only on a cached scan under BADGE_CACHE.maxAnalyzeBytes
 *    (src/worker/env.ts); bigger scans get "view report". The result is cached in KV as
 *    "badge:v3:<owner/repo lowercase>" for 24 h, so the engine runs at most once a day per repo.
 *  - No cached scan yet: the Worker starts a scan in the background and answers a short-lived
 *    "scanning…" badge. Errors give an `isError` badge.
 *  - The badge links to the live Provably report, which is the proof.
 */
export interface ShieldsEndpointBadge {
  schemaVersion: 1;
  label: string;
  message: string;
  color?: string;
  isError?: boolean;
  cacheSeconds?: number;
}

/* ========================================================================================
 * Report: analyze(scan) -> Report. Rendered by src/web. Pure data, JSON-serialisable.
 * ======================================================================================== */

/**
 * Two kinds of result, kept apart:
 *  - `estimate` (the headline of the page): the AI likelihood (internally: the calibrated chance that
 *    30%+ of the repo was built with AI) and its top reasons, from patterns plus proof (see ./estimate).
 *  - The declared-AI headlines (proof): count only tier A/B items in `evidence`, through each
 *    item's `counts` field. Config files, tier C agents and patterns never change these %.
 *  - There is no per-person result field. Do not add one.
 *  - Human emails never appear anywhere in a Report. A snippet may show only the AI identity
 *    or text that matched; titles must have email-like text redacted.
 */
export interface Report {
  schemaVersion: number;
  repo: ReportRepo;
  /** The AI estimate: the AI likelihood and the reasons behind it. */
  estimate: Estimate;
  /**
   * "Where to look": the unsigned commits and PRs that read most like an AI agent's, up to 5 each
   * (src/engine/leads.ts). A place to start checking, never proof; empty without the text model.
   */
  leads?: Leads;
  /** Markers for the commits-over-time chart, oldest first, each a GitHub link (src/engine/timeline.ts). */
  timeline?: TimelineMarker[];
  /** Two separate proof headlines; the UI always says which one it shows and its sample size. */
  headline: {
    commits: Headline;
    prs: Headline;
  };
  /**
   * Tier A and B items on commits and merged PRs, newest first. Every item links to GitHub.
   * Only items with a non-null `counts.commit` / `counts.pr` feed the headlines (an item about
   * a commit outside the sample is shown but does not count).
   */
  evidence: Evidence[];
  /**
   * Repo-level evidence: AI config files at HEAD (source 'repo-file'). Tier A, `counts` both
   * null: shown, never counted. Kept apart so no list or number mixes them with commit/PR proof.
   */
  repoEvidence: Evidence[];
  /** Tier C items: possible org-internal agents we cannot verify. `counts` both null. Never counted. */
  unverified: Evidence[];
  /** Per-tool counts for tier A/B tools only (overlapping: one commit can name two tools). */
  tools: ToolCount[];
  /** Things that only look AI-like. Shown in a separate section; never change a %. */
  patterns: Pattern[];
  /** Commits over time for the chart (sampled commits only). */
  series: CommitSeries;
  /** "Questions to ask" for reviewers: prompts, never accusations. */
  questions: Question[];
  /** Facts about the scan: sample sizes, partial data, repo facts. */
  notes: Note[];
  /** Where the data came from. */
  source: {
    scanSchemaVersion: number;
    fetchedAt: string;
    headSha: string | null;
    limits: ScanLimits;
    /** Deeper scan info (null: a standard scan). */
    depth?: ScanDepthInfo | null;
    /** Code samples the code check measured (0 or absent: it did not run). */
    codeSamples?: number;
  };
}

export interface ReportRepo {
  owner: string;
  name: string;
  nameWithOwner: string;
  /** github.com link to the repo. */
  url: GitHubUrl;
  defaultBranch: string | null;
  /** scan.requested if it differs from nameWithOwner ignoring case (renamed/transferred), else null. */
  renamedFrom: string | null;
  isFork: boolean;
  isArchived: boolean;
  createdAt: string;
  pushedAt: string | null;
}

/**
 * One headline number: "at least {percentFloor}% of the latest {sampleSize} commits
 * (of {total}) carry declared AI use".
 * The % is of the SAMPLE (latest commits / merged PRs we fetched), not the whole history.
 * Every field is derivable from `Report.evidence` (see ./counting): the UI can always list
 * exactly the items behind a number.
 */
export interface Headline {
  /**
   * Distinct non-null `counts.commit` (commits headline) or `counts.pr` (PRs headline) values
   * over tier A/B items in Report.evidence.
   */
  declared: number;
  /** Items actually examined (commits.length or prs.length). All commits count, merges and bots included. */
  sampleSize: number;
  /** Items in the whole repo (repo.totalCommits / repo.totalMergedPrs); null when GitHub could not say. */
  total: number | null;
  /**
   * floor(100 * declared / sampleSize). Rounded DOWN so "at least X%" stays true
   * (1 of 3 = 33, never 34; 1 of 1000 = 0: the UI should then say "under 1%", not "0%").
   * null when sampleSize is 0.
   */
  percentFloor: number | null;
  /** More items exist than were sampled (limits.hit.commits / limits.hit.prs). */
  truncated: boolean;
  /**
   * Date range the sample covers, so the UI can say "latest 200 merged PRs, since <date>".
   * Commits: committedDate. PRs: mergedAt (min/max; the sample itself is by creation date).
   * Both null when the sample is empty.
   */
  span: { oldest: string | null; newest: string | null };
  /** How many `declared` items have tier A evidence (the rest are tier B only). */
  byTier: { A: number; B: number };
  /**
   * How many `declared` items were found only thanks to PR data (SquashTrace): every tier A/B
   * evidence item that counts for the item has squashTrace === true.
   */
  viaSquashTrace: number;
}

export type Tier = 'A' | 'B' | 'C';

/** Tool label used for tier B items (a human declaration that may not name a tool). */
export const DECLARED_TOOL = 'declared';

/** What kind of signal matched. */
export type EvidenceKind =
  /** "Co-authored-by: Claude <noreply@anthropic.com>" (commit or text trailer). */
  | 'co-author-trailer'
  /** Commit author is an AI identity. */
  | 'commit-author'
  /** Commit committer is an AI identity. */
  | 'commit-committer'
  /** "Generated with [Claude Code]" style footer, or "aider: " prefix. */
  | 'generated-footer'
  /** Agent session link (claude.ai/code, chatgpt.com/codex/tasks, app.devin.ai/sessions, ...). */
  | 'session-link'
  /** PR opened by an AI bot account (claude[bot], devin-ai-integration[bot], ...). */
  | 'pr-author'
  /** AI tool config file in the repo (CLAUDE.md, AGENTS.md, .cursor/, ...). Repo-level only. */
  | 'config-file'
  /** An AI tool config file that was added and later deleted: one item for the add, one for the delete commit. Repo-level only. */
  | 'config-removed'
  /** A .gitignore line that hides AI tool files (".claude/", "CLAUDE.md", ...): the tool is used but kept out of git. Repo-level only. */
  | 'config-ignored'
  /** Tier B: explicit human declaration ("- [x] AI assistance was used", "Made with AI", ...). */
  | 'declaration'
  /**
   * Tier B, weaker: a disclosure that AI helped, without saying how much: a ticked box ("- [x] If AI tools
   * were used, I have disclosed which ones") or an "Assisted-by: Claude" line, with nothing saying the AI wrote the code. Declared AI use, shown with its link, but it does not
   * count toward the 30%-declared rule (it covers anything from "helped investigate" to "wrote it all").
   */
  | 'disclosure'
  /** Tier C: org-internal agent we cannot verify. */
  | 'unverified-agent';

/**
 * Where the signal was found. One signal in one place is ONE item: when a PR's own commit is
 * also a sampled default-branch commit (true merge: same sha; rebase merge: same authoredDate
 * and message), it is reported once with source 'commit' and `counts.pr` set, never again as
 * 'pr-commit'.
 */
export type EvidenceSource =
  /** A sampled default-branch commit (message, author or committer). */
  | 'commit'
  /**
   * A sampled PR's mergeCommit that is NOT in the commit sample (older than the latest 500).
   * It is on the default branch, so it is never squashTrace; it counts for the PR only.
   */
  | 'merge-commit'
  /** A merged PR's author account. */
  | 'pr-author'
  /** A merged PR's description (after stripping review-bot blocks and HTML comments). */
  | 'pr-description'
  /** One of a merged PR's own branch commits that is not itself a sampled default-branch commit. */
  | 'pr-commit'
  /** A file or folder in the repo at HEAD (Report.repoEvidence only). */
  | 'repo-file';

/** What the evidence is about. */
export type EvidenceSubject =
  | {
      type: 'commit';
      sha: string;
      /** First line, max ~100 chars, emails redacted. */
      title: string;
    }
  | {
      type: 'pr';
      number: number;
      title: string;
      /** Set when source is 'pr-commit': the PR own commit that matched. */
      commitSha?: string;
    }
  | { type: 'file'; path: string };

/** A github.com link. Every claim links to its proof. */
export type GitHubUrl = `https://github.com/${string}`;

/**
 * Which headline items an evidence item backs. This is the ONLY thing headlines are computed
 * from (see ./counting).
 *  - commit: the sha of a commit IN THE COMMIT SAMPLE that this item backs, else null.
 *      source 'commit'                -> that commit's sha.
 *      PR data of a squash-merged PR  -> the squash commit's sha (credit), only if it is in the
 *                                        sample. Never for merge/rebase/unknown merges.
 *      'merge-commit'                 -> null (outside the sample by definition).
 *  - pr: the number of a PR IN THE PR SAMPLE that this item backs, else null.
 *      PR data (author, description, own commits) -> that PR.
 *      source 'commit' / 'merge-commit' -> the sampled PR whose mergeCommit it is, or whose own
 *        commit it is (true merge: same sha; rebase: same authoredDate + message). If several
 *        sampled PRs contain it, the one merged first.
 *  - Both null for tier C items and repo files.
 */
export interface EvidenceCounts {
  commit: string | null;
  pr: number | null;
}

export interface Evidence {
  /** Unique within the report; safe as an HTML id (letters, digits, '-'). */
  id: string;
  tier: Tier;
  /** Tool display name ("Claude", "Copilot", ...), or DECLARED_TOOL for tier B. Tier C: agent name. */
  tool: string;
  kind: EvidenceKind;
  source: EvidenceSource;
  subject: EvidenceSubject;
  /**
   * The matched text only, short (<= ~120 chars), e.g. "Co-authored-by: Claude <noreply@anthropic.com>"
   * or "…Generated with [Claude Code]…". For identity hits (author, committer, co-author, PR
   * author) ONLY the matched AI identity substring (e.g. "noreply@anthropic.com",
   * "devin-ai-integration[bot]"), never a reconstructed "Name <email>", so a human co-author
   * or a human name never leaks in.
   */
  snippet: string;
  /** Required github.com link to the proof (commit, PR, PR commit, or file at headSha). */
  url: GitHubUrl;
  counts: EvidenceCounts;
  /**
   * SquashTrace: true only when the item comes from PR data (source 'pr-author',
   * 'pr-description' or 'pr-commit') AND the PR's work on the default branch carries no tier
   * A/B evidence of its own. With MergeStyle from classifyMerge():
   *  - 'squash': true iff the mergeCommit (the squash commit) has no tier A/B evidence.
   *  - 'merge' / 'rebase': 'pr-commit' items are never true (those commits are on the branch).
   *    Description/author items are true iff the mergeCommit and ALL the PR's own commits were
   *    seen (none capped or missing) and none has tier A/B evidence.
   *  - 'unknown' (incl. null mergeCommit): always false. Conservative.
   * Always false for sources 'commit', 'merge-commit' and 'repo-file'. Consequence: among the
   * items with the same counts.pr, either all are squashTrace or none are.
   */
  squashTrace: boolean;
  /** ISO date of the commit (committedDate) or PR (mergedAt); for a config file the date it was first added (null if unknown). */
  date: string | null;
}

export interface ToolCount {
  tool: string;
  /** Proof only. Tier C agents are listed in the 'unverified-agents' Pattern, never here. */
  tier: 'A' | 'B';
  /** Sampled default-branch commits with this tool's evidence (distinct counts.commit). */
  commits: number;
  /** Sampled merged PRs with this tool's evidence (distinct counts.pr). */
  prs: number;
  /** Repo-level config files for this tool (Report.repoEvidence). */
  files: number;
}

export type PatternKind =
  /** Most of the code arrived in one commit. */
  | 'single-drop'
  /** The first commit is very large (uses rootCommit size stats). */
  | 'large-first-commit'
  /** Many commits in a short window (e.g. 3 hours). */
  | 'commit-burst'
  /** PR branches named like agent branches (claude/…, copilot/…, codex/…, cursor/…, devin/…). */
  | 'agent-branch-names'
  /** Tier C agents seen (summary of report.unverified, with per-agent counts in data). */
  | 'unverified-agents'
  /** Very short history. */
  | 'short-history'
  | (string & {});

/**
 * A neutral observation. Describes commits, PRs and time windows, never people: title,
 * description and data never name a person or login. Never changes a %.
 */
export interface Pattern {
  id: string;
  kind: PatternKind;
  title: string;
  /** Neutral wording: what was observed and why it might matter, plus innocent explanations. */
  description: string;
  /** Small label/value table backing the description. */
  data: Array<{ label: string; value: string | number }>;
  /** GitHub links that show the pattern (commits, compare views, PRs). At least one: no claim without a link. */
  links: [Link, ...Link[]];
}

export interface Link {
  label: string;
  url: GitHubUrl;
}

/**
 * Which part of the commit timeline had PR data available for SquashTrace credit.
 *  - all:   every merged PR was sampled (or the repo has none).
 *  - since: only PRs created on/after `createdFrom` were sampled; squash commits before that
 *           date cannot be credited, so the chart shades the earlier part as "no PR data".
 *  - none:  the PR list could not be fetched.
 */
export type PrCoverage = { kind: 'all' } | { kind: 'since'; createdFrom: string } | { kind: 'none' };

export interface CommitSeries {
  /** Bucket size, chosen by the engine from the sample's time span. */
  interval: 'day' | 'week' | 'month';
  /** Dates use committedDate, bucketed in UTC. */
  basis: 'committedDate';
  prCoverage: PrCoverage;
  buckets: SeriesBucket[];
}

export interface SeriesBucket {
  /** ISO date (YYYY-MM-DD) of the bucket start, UTC. */
  start: string;
  /** Sampled commits in the bucket. */
  total: number;
  /**
   * Of those, commits that are a `counts.commit` of some tier A/B item (so credited squash
   * commits are included, exactly as in headline.commits). The rest is "no declaration found",
   * NOT "human".
   */
  declared: number;
}

/**
 * A prompt for a reviewer/interviewer. Never an accusation or verdict, never names a person.
 * `basis` names at least one pattern or evidence id (patternIds.length + evidenceIds.length >= 1).
 */
export interface Question {
  id: string;
  text: string;
  /** What prompted it. */
  basis: { patternIds: string[]; evidenceIds: string[] };
  /** The specific commit or PR it is about, when it is tied to one ("Where to look"). */
  link?: { url: GitHubUrl; label: string };
}

export interface Note {
  id: string;
  kind: 'sample' | 'partial-data' | 'repo';
  text: string;
  url?: GitHubUrl;
}
