/**
 * Byline's shared contracts. Every lane (Worker, engine, web, scripts) imports these.
 *
 *   GitHub GraphQL --(Worker: fetch + splice, no parsing)--> ScanData --(engine in browser)--> Report
 *
 * ScanData  = what GET /api/scan returns: slimmed GitHub data, no conclusions.
 * Report    = what analyze(scan) returns: evidence, headline numbers, patterns. Pure data.
 * ApiError  = every non-2xx JSON body from /api/*.
 *
 * Read the "WHY" notes before changing a shape: several look odd on purpose.
 */

/* ========================================================================================
 * Caps and budget (CLAUDE.md: free plan = 50 subrequests and 10 ms CPU per Worker request)
 * ====================================================================================== */

/**
 * Hard caps for one scan. Call budget for the worst case (big repo, 200 merged PRs):
 *   1 meta + 5 commit pages + 2 PR list pages + 1 root commit stats
 *   + ceil(200 / prCommitsBatch) = 20 batches of PR own commits  =>  29 calls, under 40.
 * The Worker must stop at githubCalls even if a future change adds calls (set limits.hit.budget).
 */
export const SCAN_CAPS = {
  /** Latest default-branch commits scanned (5 pages of 100). */
  commits: 500,
  /** Latest merged PRs into the default branch (2 pages of 100). */
  prs: 200,
  /** Own commits fetched per PR (PR branch commits, for SquashTrace). Oldest-first, first N. */
  commitsPerPr: 100,
  /** PRs per `nodes(ids: [...])` call when fetching PR own commits. */
  prCommitsBatch: 10,
  /** GitHub page size for history and PR lists (GraphQL maximum). */
  pageSize: 100,
  /** Never use more GitHub calls than this for one scan (Cloudflare allows 50 subrequests). */
  githubCalls: 40,
  /**
   * Repos with at most this many commits get additions/deletions/changedFiles on every commit
   * (one page, cheap enough). Bigger repos get them only on the root commit.
   */
  smallRepoCommits: 100,
} as const;

/** Bump when ScanData changes shape. Cached KV entries with another version are ignored. */
export const SCAN_SCHEMA_VERSION = 1;
/** Bump when Report changes shape. */
export const REPORT_SCHEMA_VERSION = 1;

/* ========================================================================================
 * ScanData: GET /api/scan?repo=owner/name  ->  200 application/json
 * ======================================================================================== */

/**
 * WHY the shapes mirror GitHub GraphQL nodes (sha: oid, nested author { user { login } }, ...):
 * JSON.parse + JSON.stringify of a 1-2 MB scan would blow the Worker's 10 ms CPU limit.
 * So the GraphQL queries alias fields to exactly these names, and the Worker splices the raw
 * text of each page's `"nodes":[ ... ]` straight into the response body without parsing it.
 * Consequences for anyone editing these types:
 *  - Field names AND nesting must be producible by a GraphQL query with aliases. No renaming
 *    or flattening that GraphQL cannot express. Keep nested shapes as GitHub returns them.
 *  - Field ORDER matters for the Worker's small regexes: each array's node type starts with a
 *    unique key (commits: "sha", PRs: "prId", PR commit groups: "number") so the Worker can
 *    split/count nodes on text, and `pageInfo` is requested BEFORE `nodes` so cursors can be
 *    read from the start of a page. A JSON string can never contain an unescaped `"`, so a
 *    pattern like `{"prId":"` cannot match inside a commit message or PR body.
 *  - When a page is not in the expected form (e.g. GraphQL partial errors, null nodes), the
 *    Worker falls back to JSON.parse for that page only and re-serialises clean nodes.
 *  - Arrays never contain null: the Worker drops null nodes (fallback path). The engine may
 *    still skip nulls defensively.
 * Open string unions (`... | (string & {})`) keep JSON fixtures assignable and tolerate
 * values GitHub adds later; the engine must handle unknown values conservatively.
 */
export interface ScanData {
  /**
   * The repo as the visitor typed it ("owner/name"), e.g. an old name before a rename or
   * different letter case. Always the FIRST key: the Worker caches the body WITHOUT it and
   * splices `{"requested":"...",` onto the cached text per request, so a cache hit never
   * shows another visitor's spelling. Compare with repo.nameWithOwner to detect renames.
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
  /** Latest default-branch commits, newest first, at most SCAN_CAPS.commits. */
  commits: CommitNode[];
  /**
   * The oldest commit of the default branch (no parents), with size stats, for the
   * "large first commit" / "single drop" patterns. null if it could not be fetched.
   * May also appear in `commits` when the whole history fits in the sample.
   */
  rootCommit: CommitWithStats | null;
  /** Latest merged PRs whose base is the default branch, newest merge first. */
  prs: PullRequestNode[];
  /**
   * Each PR's own (branch) commits, fetched separately with `nodes(ids: [...])` in batches.
   * WHY separate from `prs`: they come from different GraphQL calls, and splicing must not
   * nest one response inside another. Keyed by PR number. A PR missing here was not fetched
   * (budget/timeout; see limits); a PR present with an empty nodes list has no commits.
   */
  prCommits: PrCommitsNode[];
  limits: ScanLimits;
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
  /** Commit sha at the tip of the default branch (the cache key: owner/repo@headSha). */
  headSha: string | null;
  /** Total commits reachable from HEAD (GitHub history.totalCount). */
  totalCommits: number;
  /** Total merged PRs into the default branch (pullRequests(states: MERGED, baseRefName).totalCount). */
  totalMergedPrs: number;
  /** Empty repos are answered with ApiError "empty_repo"; this is here for completeness. */
  isEmpty: boolean;
  isFork: boolean;
  isArchived: boolean;
  createdAt: string;
  /** Last push to any branch. */
  pushedAt: string | null;
  /**
   * Present if `refs/notes/ai` (Git AI notes) exists: the notes commit sha.
   * Reserved for line-level attribution later; currently only shown as a repo-level note.
   */
  aiNotesRef?: { sha: string } | null;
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
  /** 0 = root commit, 1 = normal/squash commit, 2+ = true merge commit. */
  parents: { totalCount: number };
  /**
   * Size stats are expensive for GitHub to compute, so they are only fetched for the root
   * commit (always) and for every commit in small repos (<= SCAN_CAPS.smallRepoCommits).
   */
  additions?: number;
  deletions?: number;
  changedFiles?: number;
}

/** The root commit always carries size stats. */
export interface CommitWithStats extends CommitNode {
  additions: number;
  deletions: number;
  changedFiles: number;
}

/**
 * A GitHub actor on a PR (`author { __typename login }`).
 * WHY __typename: GraphQL returns bot logins WITHOUT the "[bot]" suffix ("claude",
 * "devin-ai-integration", "dependabot", "copilot-swe-agent") with __typename "Bot".
 * A human can register the username "claude"; only __typename tells them apart.
 * The engine should treat `{__typename: "Bot", login: "claude"}` like "claude[bot]".
 */
export interface Actor {
  __typename: 'User' | 'Bot' | 'Organization' | 'Mannequin' | 'EnterpriseUserAccount' | (string & {});
  login: string;
}

/**
 * Merged PR node: `pullRequests(states: MERGED, baseRefName: <default branch>,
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
   * the last rebased commit). Fetched in full so SquashTrace works even when that commit is
   * older than the 500-commit sample. parents.totalCount >= 2 means a true merge commit.
   * null if GitHub no longer has it (rare).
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
  | 'commits_partial';

export interface ScanLimits {
  /** The caps in force for this scan (copied from SCAN_CAPS so old cached scans stay readable). */
  caps: {
    commits: number;
    prs: number;
    commitsPerPr: number;
    githubCalls: number;
  };
  /** Which caps were hit. "Hit" = there was more data than we fetched. */
  hit: {
    /** repo.totalCommits > commits.length */
    commits: boolean;
    /** repo.totalMergedPrs > prs.length */
    prs: boolean;
    /** PR numbers whose commits.totalCount > commits fetched. */
    commitsPerPr: number[];
    /** The call budget ran out before everything planned was fetched. */
    budget: boolean;
  };
  /** GitHub API calls this scan used (<= caps.githubCalls). */
  githubCalls: number;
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
 * Worker returns cached KV text as-is (no parsing), and the body must be identical for hits
 * and misses.
 */
export const API_HEADERS = {
  /** "hit" | "miss" */
  cache: 'X-Byline-Cache',
} as const;

export type CacheStatus = 'hit' | 'miss';

export type ApiErrorCode =
  /** 400: the repo input is not "owner/name" or a github.com repo URL. */
  | 'invalid_input'
  /**
   * 404: GitHub says the repo does not exist. GitHub returns the SAME answer for private repos
   * we cannot see, so the message must say "not found or private" — never just "not found".
   * The Worker must also answer this for a repo GitHub reports as private (if the server
   * token can see it): Byline only reports on public repos.
   */
  | 'not_found_or_private'
  /** 422: the repo exists but has no commits. */
  | 'empty_repo'
  /** 503: our GitHub token's rate limit is used up; retryAfterSeconds = until GitHub's reset. */
  | 'github_rate_limited'
  /** 429: this visitor is scanning too often (Byline's own abuse limit). */
  | 'rate_limited'
  /** 502: GitHub answered with an error we could not use. */
  | 'upstream_error'
  /** 504: GitHub took too long. */
  | 'upstream_timeout'
  /** 503: the server has no GITHUB_TOKEN set (owner setup not finished; see docs/OWNER-SETUP.md). */
  | 'server_not_configured'
  /** 404: unknown /api or /badge path. */
  | 'unknown_route'
  /** 405: wrong HTTP method. */
  | 'method_not_allowed'
  /** 501: endpoint exists but is not built yet. */
  | 'not_implemented'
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

/** shields.io "endpoint" badge JSON (https://shields.io/badges/endpoint-badge), served by /badge/*. */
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
 * Core rule: never blend proof and suspicion into one number.
 *  - headline counts only tier A/B evidence on commits / merged PRs.
 *  - Repo-level config files (CLAUDE.md, ...) are evidence but NEVER change a percentage.
 *  - Tier C (unverified agents) and patterns never change a percentage.
 *  - There is no per-person verdict field and no blended score. Do not add one.
 *  - Human emails never appear anywhere in a Report. A snippet may show only the AI identity
 *    or text that matched; titles must have email-like text redacted.
 */
export interface Report {
  schemaVersion: number;
  repo: ReportRepo;
  /** Two separate headlines; the UI always says which one it shows and its sample size. */
  headline: {
    commits: Headline;
    prs: Headline;
  };
  /** Tier A and B items (counted proof), newest first. Every item links to GitHub. */
  evidence: Evidence[];
  /** Tier C items: possible org-internal agents we cannot verify. Shown, never counted. */
  unverified: Evidence[];
  /** Per-tool counts (overlapping: one commit can name two tools). */
  tools: ToolCount[];
  /** Things that only look AI-like. Shown in a separate section; never change a %. */
  patterns: Pattern[];
  /** Commits over time for the chart (sampled commits only). */
  series: CommitSeries;
  /** "Questions to ask" for reviewers: prompts, never accusations. */
  questions: Question[];
  /** What this report cannot see (always includes the "undeclared AI use is invisible" note). */
  notes: Note[];
  /** Where the data came from. */
  source: {
    scanSchemaVersion: number;
    fetchedAt: string;
    headSha: string | null;
    limits: ScanLimits;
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
 */
export interface Headline {
  /** Sampled items with at least one tier A/B evidence item (directly or credited via its PR). */
  declared: number;
  /** Items actually examined (commits.length or prs.length). All commits count, merges and bots included. */
  sampleSize: number;
  /** Items that exist in the whole repo (repo.totalCommits / repo.totalMergedPrs). */
  total: number;
  /**
   * floor(100 * declared / sampleSize). Rounded DOWN so "at least X%" stays true
   * (1 of 3 = 33, never 34; 1 of 1000 = 0 — the UI should then say "under 1%", not "0%").
   * null when sampleSize is 0.
   */
  percentFloor: number | null;
  /** sampleSize < total: the % describes only the latest items. */
  truncated: boolean;
  /** How many `declared` items have tier A evidence (the rest are tier B only). */
  byTier: { A: number; B: number };
  /**
   * How many `declared` items were found only thanks to PR data (SquashTrace): no tier A/B
   * evidence in the main-branch commit itself.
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
  /** Tier B: explicit human declaration ("- [x] AI assistance was used", "Made with AI", ...). */
  | 'declaration'
  /** Tier C: org-internal agent we cannot verify. */
  | 'unverified-agent';

/** Where the signal was found. */
export type EvidenceSource =
  /** A default-branch commit (message, author or committer). */
  | 'commit'
  /** A merged PR's author account. */
  | 'pr-author'
  /** A merged PR's description (after stripping review-bot blocks and HTML comments). */
  | 'pr-description'
  /** One of a merged PR's own branch commits (SquashTrace). */
  | 'pr-commit'
  /** A file or folder in the repo at HEAD. */
  | 'repo-file';

/** What the evidence is about. */
export type EvidenceSubject =
  | { type: 'commit'; sha: string; /** First line, max ~100 chars, emails redacted. */ title: string }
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
   * or "…Generated with [Claude Code]…". Never a human name+email.
   */
  snippet: string;
  /** Required github.com link to the proof (commit, PR, PR commit, or file at headSha). */
  url: GitHubUrl;
  /**
   * SquashTrace: true when this evidence comes from PR data (description, author, own commits)
   * and is NOT visible on the default branch: the PR's mergeCommit carries no tier A/B
   * evidence of its own. Exception: after a true merge (mergeCommit has 2+ parents) the PR's
   * own commits are on the branch themselves, so evidence from them is never squashTrace
   * (description/author evidence of that PR still can be).
   */
  squashTrace: boolean;
  /**
   * For PR evidence: the main-branch commit this evidence credits in the COMMITS headline,
   * else null. Only a squash commit is credited: mergeCommit with exactly 1 parent whose
   * message ends its first line with "(#<number>)" (GitHub's squash marker) or is otherwise
   * clearly the squash of this PR. Never a true merge commit (2+ parents): the PR's own
   * commits are already on the branch and count for themselves. Rebase merges (1 parent,
   * no marker, PR had several commits) are NOT credited — be conservative.
   */
  creditsCommit: string | null;
  /** ISO date of the commit (committedDate) or PR (mergedAt); null for files. */
  date: string | null;
}

export interface ToolCount {
  tool: string;
  tier: Tier;
  /** Sampled default-branch commits with this tool's evidence (incl. credited squash commits). */
  commits: number;
  /** Sampled merged PRs with this tool's evidence. */
  prs: number;
  /** Repo-level config files for this tool. */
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
  /** Tier C agents seen (summary of report.unverified). */
  | 'unverified-agents'
  /** Very short history. */
  | 'short-history'
  | (string & {});

/** A neutral observation. Describes data, never people; never changes a %. */
export interface Pattern {
  id: string;
  kind: PatternKind;
  title: string;
  /** Neutral wording: what was observed and why it might matter, plus innocent explanations. */
  description: string;
  /** Small label/value table backing the description. */
  data: Array<{ label: string; value: string | number }>;
  /** GitHub links that show the pattern (commits, compare views, PRs). */
  links: Link[];
}

export interface Link {
  label: string;
  url: GitHubUrl;
}

export interface CommitSeries {
  /** Bucket size, chosen by the engine from the sample's time span. */
  interval: 'day' | 'week' | 'month';
  /** Dates use committedDate, bucketed in UTC. */
  basis: 'committedDate';
  buckets: SeriesBucket[];
}

export interface SeriesBucket {
  /** ISO date (YYYY-MM-DD) of the bucket start, UTC. */
  start: string;
  /** Sampled commits in the bucket. */
  total: number;
  /** Of those, commits with tier A/B evidence. The rest is "no declaration found", NOT "human". */
  declared: number;
}

/** A prompt for a reviewer/interviewer. Never an accusation or verdict. */
export interface Question {
  id: string;
  text: string;
  /** What prompted it. */
  basis: { patternIds: string[]; evidenceIds: string[] };
}

export interface Note {
  id: string;
  kind: 'cannot-detect' | 'sample' | 'partial-data' | 'repo';
  text: string;
  url?: GitHubUrl;
}
