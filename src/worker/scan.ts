/**
 * The scan core: GitHub GraphQL -> ScanData JSON text (see src/engine/types.ts, "ScanData").
 *
 * CPU budget is 10 ms per Worker request, so big pages are never JSON.parsed here: each page's
 * `"nodes":[ ... ]` is cut out of the raw response bytes and spliced into the body. Only small
 * responses (repo meta, the root commit) and malformed pages (the fallback) are parsed.
 *
 * Call budget (worst case, see SCAN_CAPS): meta (+1 retry) + 5 commit pages (+1 stats retry for
 * a small repo) + 2 PR pages + 1 root commit + 20 PR-commit batches + 2 config-file dates = 33 <= 40. A hard counter
 * refuses call number 41 whatever happens (limits.hit.budget).
 *
 * Every value sent to GitHub (owner, name, branch, sha, cursors, ids, page sizes) is a GraphQL
 * VARIABLE, never pasted into the query text.
 */
import {
  API_ERROR_STATUS,
  MORE_CAPS,
  SCAN_CAPS,
  SCAN_SCHEMA_VERSION,
  type ApiError,
  type ApiErrorCode,
  type ConfigHistoryEntry,
  type RepoInfo,
  type ScanLimits,
  type ScanWarningCode,
  type TreeEntry,
} from '../engine/types';
import { formatRepo, isValidOwner, isValidRepoName } from '../engine/repo';
import { CONFIG_FILE_RULES, configFilePaths } from '../engine/config-files';

export const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';

export interface ScanDeps {
  token: string;
  fetch: typeof fetch;
  graphqlUrl?: string;
  /** Clock for fetchedAt and Retry-After maths (tests). Default Date.now. */
  now?: () => number;
  /** Per-call timeout in ms. Default 15 s. */
  timeoutMs?: number;
}

export type ScanResult =
  | {
      ok: true;
      /** Full ScanData JSON text, `requested` first. */
      body: string;
      calls: number;
      /** Canonical owner/name (after renames). Cache key input. */
      nameWithOwner: string;
      headSha: string;
      /** False when a call failed for a passing reason (the scan is partial and should not be cached). */
      cacheable: boolean;
    }
  | { ok: false; status: number; error: ApiError };

/* ======================================================================================
 * Queries (exported so a unit test validates them against GitHub's public schema)
 * ==================================================================================== */

const ACTOR = 'name email user { login }';
const COMMIT_BASE = `sha: oid message authoredDate committedDate author { ${ACTOR} } committer { ${ACTOR} } parents { totalCount }`;
const COMMIT_STATS =
  'additions @include(if: $withStats) deletions @include(if: $withStats) changedFiles: changedFilesIfAvailable @include(if: $withStats)';

export const QUERIES = {
  meta: `query ProvablyMeta($owner: String!, $name: String!, $withTotal: Boolean!, $notesRef: String!, $githubDir: String!, $gitignorePath: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner name owner { login } isPrivate isEmpty isFork isArchived createdAt pushedAt
    templateRepository { nameWithOwner }
    defaultBranchRef {
      name
      target {
        ... on Commit {
          oid
          history @include(if: $withTotal) { totalCount }
          tree { entries { name type } }
          githubDir: file(path: $githubDir) { object { ... on Tree { entries { name type } } } }
          gitignore: file(path: $gitignorePath) { object { ... on Blob { text } } }
        }
      }
    }
    aiNotes: ref(qualifiedName: $notesRef) { target { oid } }
  }
}`,
  commits: `query ProvablyCommits($owner: String!, $name: String!, $head: GitObjectID!, $first: Int!, $after: String, $withStats: Boolean!) {
  repository(owner: $owner, name: $name) {
    object(oid: $head) {
      ... on Commit {
        history(first: $first, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { ${COMMIT_BASE} ${COMMIT_STATS} }
        }
      }
    }
  }
}`,
  prs: `query ProvablyPrs($owner: String!, $name: String!, $branch: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, baseRefName: $branch, orderBy: {field: CREATED_AT, direction: DESC}, first: $first, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        prId: id number title body createdAt mergedAt headRefName
        author { __typename login }
        mergeCommit { ${COMMIT_BASE} }
      }
    }
  }
}`,
  prCommits: `query ProvablyPrCommits($ids: [ID!]!, $perPr: Int!) {
  nodes(ids: $ids) {
    ... on PullRequest {
      number
      commits(first: $perPr) {
        totalCount
        nodes { commit { ${COMMIT_BASE} } }
      }
    }
  }
}`,
} as const;

/** Data path to the connection holding `nodes`, and how many `}` close the response after its `]`. */
const PATHS = {
  commits: { path: ['repository', 'object', 'history'], depth: 5 },
  prs: { path: ['repository', 'pullRequests'], depth: 4 },
  prCommits: { path: [], depth: 2 },
} as const;

/* ======================================================================================
 * Errors
 * ==================================================================================== */

export interface ScanError {
  code: ApiErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

export const MESSAGES = {
  invalid: "That doesn't look like a GitHub repo. Paste owner/name or a github.com link.",
  notFound: (repo: string) =>
    `We couldn't find a public repo called ${repo}. It may not exist, or it may be private: GitHub gives the same answer for both, and Provably only reads public repos.`,
  empty: (repo: string) => `${repo} has no commits yet, so there is nothing to report.`,
  ghRateLimited: (s: number) =>
    `Provably has used up its GitHub allowance for now. Please try again in about ${String(Math.max(1, Math.ceil(s / 60)))} minute(s).`,
  upstream: "GitHub sent an answer we couldn't use. Please try again in a minute.",
  timeout: 'GitHub took too long to answer. Please try again: big repos sometimes need a second try.',
  notConfigured:
    "This Provably server isn't set up yet: it has no working GitHub token. (Site owner: see docs/OWNER-SETUP.md.)",
  tokenLow: "Provably's GitHub allowance is running low, so deeper scans are paused for now. Standard scans still work.",
} as const;

export function apiError(e: ScanError): ApiError {
  const body: ApiError = { error: { code: e.code, message: e.message } };
  if (e.retryAfterSeconds !== undefined) body.error.retryAfterSeconds = e.retryAfterSeconds;
  return body;
}

function fail(e: ScanError): { ok: false; status: number; error: ApiError } {
  return { ok: false, status: API_ERROR_STATUS[e.code], error: apiError(e) };
}

/** Stops the whole scan (rate limit, bad token): retrying other calls cannot help. */
class ScanAbort extends Error {
  constructor(readonly scanError: ScanError) {
    super(scanError.code);
  }
}

/** Call number SCAN_CAPS.githubCalls + 1 was refused. */
class BudgetExhausted extends Error {}

/* ======================================================================================
 * GraphQL client with a hard call counter
 * ==================================================================================== */

type CallResult = { ok: true; bytes: Uint8Array; headers: Headers } | { ok: false; error: ScanError };

class Client {
  calls = 0;
  /** Lowest and highest x-ratelimit-remaining seen (GraphQL points left), for the points used. */
  minRemaining: number | null = null;
  maxRemaining: number | null = null;
  private readonly url: string;
  private readonly now: () => number;
  private readonly timeoutMs: number;

  constructor(private readonly deps: ScanDeps) {
    this.url = deps.graphqlUrl ?? GITHUB_GRAPHQL_URL;
    this.now = deps.now ?? (() => Date.now());
    this.timeoutMs = deps.timeoutMs ?? 15_000;
  }

  nowMs(): number {
    return this.now();
  }

  retryAfter(headers: Headers): number {
    const ra = Number(headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) return Math.ceil(ra);
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (Number.isFinite(reset) && reset > 0) {
      return Math.min(3600, Math.max(1, Math.ceil(reset - this.now() / 1000)));
    }
    return 60;
  }

  async call(query: string, variables: Record<string, unknown>): Promise<CallResult> {
    if (this.calls >= SCAN_CAPS.githubCalls) throw new BudgetExhausted();
    this.calls++;
    let res: Response;
    try {
      // .call(globalThis): the Workers runtime rejects fetch invoked as a method of another object.
      res = await this.deps.fetch.call(globalThis, this.url, {
        method: 'POST',
        headers: {
          authorization: `bearer ${this.deps.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': 'provably-scanner',
          // Ask for new-style node ids. Old repos' PRs otherwise come with legacy ids, and GitHub
          // adds an "extensions" deprecation block to every response that uses them.
          'x-github-next-global-id': '1',
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        return { ok: false, error: { code: 'upstream_timeout', message: MESSAGES.timeout } };
      }
      return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream } };
    }

    this.track(res.headers);
    if (res.status === 401) {
      throw new ScanAbort({ code: 'server_not_configured', message: MESSAGES.notConfigured });
    }
    if (res.status === 403 || res.status === 429) {
      // Primary limit: x-ratelimit-remaining 0. Secondary limit: retry-after or a message.
      const text = await res.text().catch(() => '');
      if (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after') || /rate limit/i.test(text)) {
        const s = this.retryAfter(res.headers);
        throw new ScanAbort({ code: 'github_rate_limited', message: MESSAGES.ghRateLimited(s), retryAfterSeconds: s });
      }
      return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream } };
    }
    if (res.status === 504 || res.status === 502) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, error: { code: 'upstream_timeout', message: MESSAGES.timeout } };
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream } };
    }
    try {
      return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
    } catch {
      return { ok: false, error: { code: 'upstream_timeout', message: MESSAGES.timeout } };
    }
  }

  private track(h: Headers): void {
    const raw = h.get('x-ratelimit-remaining');
    const r = raw === null ? Number.NaN : Number(raw);
    if (!Number.isFinite(r)) return;
    this.minRemaining = this.minRemaining === null ? r : Math.min(this.minRemaining, r);
    this.maxRemaining = this.maxRemaining === null ? r : Math.max(this.maxRemaining, r);
  }

  /**
   * Points used are NOT measured from the headers: in December 2026 the spread of
   * x-ratelimit-remaining across one scan's calls was 10-100x the real cost (GitHub's
   * /rate_limit showed about 8 points for a standard scan, 24 for Deep). Always null; the
   * depth check (scripts/estimate/depth-check.ts) measures points exactly with /rate_limit.
   */
  points(): number | null {
    return null;
  }

  /** Throw ScanAbort if a parsed GraphQL response reports a rate limit. */
  checkGraphqlErrors(parsed: unknown, headers: Headers): void {
    const errors = (parsed as { errors?: Array<{ type?: string }> } | null)?.errors;
    if (Array.isArray(errors) && errors.some((e) => e?.type === 'RATE_LIMITED')) {
      const s = this.retryAfter(headers);
      throw new ScanAbort({ code: 'github_rate_limited', message: MESSAGES.ghRateLimited(s), retryAfterSeconds: s });
    }
  }
}

/* ======================================================================================
 * Splicing
 * ==================================================================================== */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface Page {
  /** The nodes' JSON text without the surrounding [ ], '' for no nodes. */
  content: string;
  /** UTF-8 byte length of content. */
  bytes: number;
  hasNextPage: boolean;
  endCursor: string | null;
  totalCount: number | null;
  /** True if the response had GraphQL errors (fallback path). */
  hadErrors: boolean;
}

const NODES_KEY = '"nodes":[';

function isWs(b: number | undefined): boolean {
  return b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;
}

function readPageInfo(text: string): { hasNextPage: boolean; endCursor: string | null; totalCount: number | null } {
  const next = /"hasNextPage":\s*(true|false)/.exec(text);
  const cursor = /"endCursor":\s*(null|"(?:[^"\\]|\\.)*")/.exec(text);
  const total = /"totalCount":\s*(\d+)/.exec(text);
  let endCursor: string | null = null;
  if (cursor?.[1] !== undefined && cursor[1] !== 'null') {
    try {
      endCursor = JSON.parse(cursor[1]) as string;
    } catch {
      endCursor = null;
    }
  }
  return {
    hasNextPage: next?.[1] === 'true',
    endCursor,
    totalCount: total?.[1] !== undefined ? Number(total[1]) : null,
  };
}

/**
 * Fast path: cut the nodes out of the raw bytes. Returns null when the page is not in the
 * expected form (errors, nulls, unexpected ending); the caller then uses the parse fallback.
 */
export function trySplice(bytes: Uint8Array, depth: number): Page | null {
  const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (!head.startsWith('{"data":{')) return null;
  const i = head.indexOf(NODES_KEY);
  if (i < 0) return null;
  const pre = head.slice(0, i);
  // ASCII only before the nodes, so the string index equals the byte index.
  if (!/^[\x20-\x7e]*$/.test(pre) || pre.includes('"errors"')) return null;

  let end = bytes.length;
  while (end > 0 && isWs(bytes[end - 1])) end--;
  for (let k = 0; k < depth; k++) {
    end--;
    if (bytes[end] !== 0x7d) return null; // }
  }
  end--;
  if (bytes[end] !== 0x5d) return null; // ]
  const start = i + NODES_KEY.length;
  if (end < start) return null;

  const slice = bytes.subarray(start, end);
  const content = decoder.decode(slice);
  // Arrays never contain null (contract): a null node means errors; parse and drop it.
  if (/^\s*null/.test(content) || content.includes('},null') || content.includes('null,{')) return null;
  // GitHub can append top-level "errors" or "extensions" (e.g. deprecation warnings for old PR
  // ids) AFTER "data". Its tail can also end in "]}}", so the ending check above can pass while
  // the slice runs past the nodes into that block. Our nodes have no such keys, and inside a JSON
  // string the quotes would be escaped, so an unescaped key here means "not the expected form".
  if (content.includes('"extensions":') || content.includes('"errors":')) return null;
  return { content, bytes: slice.length, ...readPageInfo(pre), hadErrors: false };
}

function dropNulls(nodes: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const n of nodes) {
    if (n === null || typeof n !== 'object' || Object.keys(n).length === 0) continue;
    const commits = (n as { commits?: { nodes?: unknown } }).commits;
    if (commits && Array.isArray(commits.nodes)) {
      commits.nodes = commits.nodes.filter((c) => c !== null && typeof c === 'object');
    }
    out.push(n);
  }
  return out;
}

/** Slow path: parse this one page, drop null nodes, re-serialise. null if there is no data. */
function fallbackPage(client: Client, bytes: Uint8Array, headers: Headers, path: readonly string[]): Page | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }
  client.checkGraphqlErrors(parsed, headers);
  const root = parsed as { data?: unknown; errors?: unknown[] } | null;
  let cur: unknown = root?.data;
  for (const k of path) cur = (cur as Record<string, unknown> | null | undefined)?.[k];
  const conn = cur as { nodes?: unknown; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown }; totalCount?: unknown } | null | undefined;
  if (!conn || !Array.isArray(conn.nodes)) return null;
  const content = dropNulls(conn.nodes)
    .map((n) => JSON.stringify(n))
    .join(',');
  return {
    content,
    bytes: encoder.encode(content).length,
    hasNextPage: conn.pageInfo?.hasNextPage === true,
    endCursor: typeof conn.pageInfo?.endCursor === 'string' ? conn.pageInfo.endCursor : null,
    totalCount: typeof conn.totalCount === 'number' ? conn.totalCount : null,
    hadErrors: Array.isArray(root?.errors) && root.errors.length > 0,
  };
}

type PageResult = { ok: true; page: Page } | { ok: false; error: ScanError };

async function fetchPage(
  client: Client,
  query: string,
  variables: Record<string, unknown>,
  shape: { path: readonly string[]; depth: number },
): Promise<PageResult> {
  const r = await client.call(query, variables);
  if (!r.ok) return r;
  const page = trySplice(r.bytes, shape.depth) ?? fallbackPage(client, r.bytes, r.headers, shape.path);
  if (!page) return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream } };
  return { ok: true, page };
}

/* ======================================================================================
 * Meta
 * ==================================================================================== */

export interface Meta {
  requested: string;
  repo: RepoInfo;
  /** non-null: empty repos are an error. */
  defaultBranch: string;
  headSha: string;
  rootFiles: TreeEntry[] | null;
  githubDir: TreeEntry[] | null;
  /** .gitignore lines that hide AI tool files (at most 20), [] when none or no .gitignore. */
  gitignoreAi: string[];
  totalUnknown: boolean;
}

/**
 * Slim the .gitignore to the lines that hide AI tool files or folders (CLAUDE.md, .claude/,
 * .cursor/, AGENTS.md, .aider*, .windsurf*, .junie/, copilot-instructions, ...). Cheap: one
 * regex per line of a file GitHub already sent; the engine reads them (src/engine/hidden-traces.ts).
 */
const GITIGNORE_AI = /(^|\/|\*)(\.?claude|\.cursor|\.aider|\.windsurf|\.junie|\.clinerules|\.continue|\.codex|\.gemini|\.roo|\.kiro|\.amazonq|\.copilot|agents\.md|claude\.md|gemini\.md|copilot-instructions)/i;
export function gitignoreAiLines(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || text === '') return [];
  const out: string[] = [];
  for (const raw of text.slice(0, 100_000).split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;
    if (GITIGNORE_AI.test(line)) out.push(line.slice(0, 80));
    if (out.length >= 20) break;
  }
  return out;
}

interface MetaJson {
  data?: {
    repository?: {
      nameWithOwner: string;
      name: string;
      owner: { login: string };
      isPrivate: boolean;
      isEmpty: boolean;
      isFork: boolean;
      isArchived: boolean;
      createdAt: string;
      pushedAt: string | null;
      templateRepository?: { nameWithOwner: string } | null;
      defaultBranchRef: {
        name: string;
        target: {
          oid?: string;
          history?: { totalCount: number };
          tree?: { entries?: Array<{ name: string; type: string }> | null };
          githubDir?: { object?: { entries?: Array<{ name: string; type: string }> | null } | null } | null;
          gitignore?: { object?: { text?: string | null } | null } | null;
        } | null;
      } | null;
      aiNotes: { target: { oid: string } | null } | null;
    } | null;
  } | null;
  errors?: Array<{ type?: string }>;
}

function entries(list: Array<{ name: string; type: string }> | null | undefined): TreeEntry[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((e) => ({ name: e.name, type: e.type }));
}

type MetaResult = { ok: true; meta: Meta } | { ok: false; error: ScanError; retry: boolean };

async function metaOnce(client: Client, owner: string, name: string, withTotal: boolean): Promise<MetaResult> {
  const requested = formatRepo({ owner, name });
  const r = await client.call(QUERIES.meta, { owner, name, withTotal, notesRef: 'refs/notes/ai', githubDir: '.github', gitignorePath: '.gitignore' });
  if (!r.ok) return { ok: false, error: r.error, retry: true };
  let json: MetaJson;
  try {
    json = JSON.parse(decoder.decode(r.bytes)) as MetaJson;
  } catch {
    return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream }, retry: true };
  }
  client.checkGraphqlErrors(json, r.headers);
  const repo = json.data?.repository;
  if (!repo) {
    if (json.errors?.some((e) => e.type === 'NOT_FOUND') || (json.data && json.data.repository === null)) {
      return { ok: false, error: { code: 'not_found_or_private', message: MESSAGES.notFound(requested) }, retry: false };
    }
    return { ok: false, error: { code: 'upstream_error', message: MESSAGES.upstream }, retry: true };
  }
  if (repo.isPrivate) {
    return { ok: false, error: { code: 'not_found_or_private', message: MESSAGES.notFound(requested) }, retry: false };
  }
  if (repo.isEmpty || !repo.defaultBranchRef) {
    return { ok: false, error: { code: 'empty_repo', message: MESSAGES.empty(repo.nameWithOwner) }, retry: false };
  }
  const target = repo.defaultBranchRef.target;
  if (!target?.oid) {
    // history.totalCount timing out nulls the whole target: retry without it.
    return { ok: false, error: { code: 'upstream_timeout', message: MESSAGES.timeout }, retry: true };
  }
  const totalCommits = withTotal && target.history ? target.history.totalCount : null;
  if (totalCommits === 0) {
    return { ok: false, error: { code: 'empty_repo', message: MESSAGES.empty(repo.nameWithOwner) }, retry: false };
  }
  const notes = repo.aiNotes?.target?.oid;
  return {
    ok: true,
    meta: {
      requested,
      defaultBranch: repo.defaultBranchRef.name,
      headSha: target.oid,
      rootFiles: entries(target.tree?.entries),
      githubDir: target.githubDir?.object ? (entries(target.githubDir.object.entries) ?? []) : [],
      gitignoreAi: gitignoreAiLines(target.gitignore?.object?.text),
      totalUnknown: totalCommits === null,
      repo: {
        owner: repo.owner.login,
        name: repo.name,
        nameWithOwner: repo.nameWithOwner,
        defaultBranch: repo.defaultBranchRef.name,
        headSha: target.oid,
        totalCommits,
        totalMergedPrs: null,
        isEmpty: false,
        isFork: repo.isFork,
        isArchived: repo.isArchived,
        templateRepository: repo.templateRepository?.nameWithOwner ?? null,
        createdAt: repo.createdAt,
        pushedAt: repo.pushedAt,
        aiNotesRef: notes ? { sha: notes } : null,
      },
    },
  };
}

/** The scan's session: one client (one call counter) shared by fetchMeta and scanWithMeta. */
export interface ScanSession {
  client: unknown;
}

export function createSession(deps: ScanDeps): ScanSession {
  return { client: new Client(deps) };
}

function clientOf(s: ScanSession): Client {
  return s.client as Client;
}

export function callsUsed(s: ScanSession): number {
  return clientOf(s).calls;
}

/**
 * Repo meta: canonical name, default branch, HEAD sha, root files. One call (two if GitHub
 * times out counting the history; the retry skips the count: warning total_unknown).
 */
export async function fetchMeta(
  session: ScanSession,
  owner: string,
  name: string,
): Promise<{ ok: true; meta: Meta } | { ok: false; status: number; error: ApiError }> {
  if (!isValidOwner(owner) || !isValidRepoName(name)) return fail({ code: 'invalid_input', message: MESSAGES.invalid });
  const client = clientOf(session);
  try {
    let r = await metaOnce(client, owner, name, true);
    if (!r.ok && r.retry) r = await metaOnce(client, owner, name, false);
    return r.ok ? r : fail(r.error);
  } catch (e) {
    if (e instanceof ScanAbort) return fail(e.scanError);
    if (e instanceof BudgetExhausted) return fail({ code: 'upstream_error', message: MESSAGES.upstream });
    throw e;
  }
}

/* ======================================================================================
 * The scan
 * ==================================================================================== */

interface PrInfo {
  id: string;
  number: number;
  /** mergeCommit.parents.totalCount, null when mergeCommit is null. */
  mergeParents: number | null;
}

const PR_HEAD_RE = /\{"prId":"([^"\\]*)","number":(\d+)/g;
const PARENTS_RE = /"parents":\{"totalCount":(\d+)\}/;
const MERGE_NULL_RE = /"mergeCommit":null/;

/** Read PR ids/numbers and merge-commit parent counts from a PR page's raw text. */
export function readPrs(content: string): PrInfo[] {
  const heads: Array<{ index: number; id: string; number: number }> = [];
  for (const m of content.matchAll(PR_HEAD_RE)) {
    heads.push({ index: m.index, id: m[1] ?? '', number: Number(m[2]) });
  }
  return heads.map((h, k) => {
    const seg = content.slice(h.index, heads[k + 1]?.index ?? content.length);
    const parents = MERGE_NULL_RE.test(seg) ? null : PARENTS_RE.exec(seg);
    return { id: h.id, number: h.number, mergeParents: parents?.[1] !== undefined ? Number(parents[1]) : null };
  });
}

const PR_COMMITS_HEAD_RE = /\{"number":(\d+),"commits":\{"totalCount":(\d+),/g;

/** PR numbers present in a PR-commits batch, and those whose commits were capped. */
export function readPrCommits(content: string): { numbers: number[]; capped: number[] } {
  const numbers: number[] = [];
  const capped: number[] = [];
  for (const m of content.matchAll(PR_COMMITS_HEAD_RE)) {
    const n = Number(m[1]);
    numbers.push(n);
    if (Number(m[2]) > SCAN_CAPS.commitsPerPr) capped.push(n);
  }
  return { numbers, capped };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

interface CommitsOutcome {
  pages: Page[];
  hit: boolean;
  error: ScanError | null;
}

/**
 * Fetch the full scan for a repo whose meta is known (one shared call counter with fetchMeta).
 */
export async function scanWithMeta(session: ScanSession, meta: Meta): Promise<ScanResult> {
  const client = clientOf(session);
  const { repo } = meta;
  const vars = { owner: repo.owner, name: repo.name };
  const warnings = new Set<ScanWarningCode>();
  const hit: ScanLimits['hit'] = { commits: false, prs: false, commitsPerPr: [], budget: false, size: false };
  let transient = false;
  if (meta.totalUnknown) warnings.add('total_unknown');
  if (meta.rootFiles === null) warnings.add('files_unavailable');

  const total = repo.totalCommits;
  const small = total !== null && total <= SCAN_CAPS.smallRepoCommits;
  const maxPages = Math.ceil(SCAN_CAPS.commits / SCAN_CAPS.pageSize);
  const maxPrPages = Math.ceil(SCAN_CAPS.prs / SCAN_CAPS.pageSize);

  /** Run fn; budget exhaustion becomes `hit.budget` and the fallback value. */
  async function guarded<T>(fn: () => Promise<T>, onBudget: T): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof BudgetExhausted) {
        hit.budget = true;
        return onBudget;
      }
      throw e;
    }
  }

  async function commitsTask(): Promise<CommitsOutcome> {
    const out: CommitsOutcome = { pages: [], hit: false, error: null };
    let after: string | null = null;
    for (let i = 0; i < maxPages; i++) {
      const pageVars = { ...vars, head: meta.headSha, first: SCAN_CAPS.pageSize, after };
      const ok: boolean = await guarded(async () => {
        let r = await fetchPage(client, QUERIES.commits, { ...pageVars, withStats: small }, PATHS.commits);
        if (small && (!r.ok || r.page.hadErrors)) {
          // GitHub timed out computing stats: fetch the page again without them.
          r = await fetchPage(client, QUERIES.commits, { ...pageVars, withStats: false }, PATHS.commits);
          if (r.ok) warnings.add('stats_unavailable');
        }
        if (!r.ok) {
          if (i === 0) out.error = r.error;
          else {
            warnings.add('commits_partial');
            transient = true;
          }
          return false;
        }
        out.pages.push(r.page);
        if (!r.page.hasNextPage || r.page.endCursor === null) return false;
        if (i === maxPages - 1) out.hit = true;
        after = r.page.endCursor;
        return true;
      }, false);
      if (!ok) break;
    }
    if (hit.budget && out.pages.length > 0 && out.pages.length < maxPages && out.pages[out.pages.length - 1]?.hasNextPage) {
      warnings.add('commits_partial');
    }
    return out;
  }

  async function prsTask(): Promise<Page[]> {
    const pages: Page[] = [];
    let after: string | null = null;
    for (let i = 0; i < maxPrPages; i++) {
      const cont: boolean = await guarded(async () => {
        const r = await fetchPage(
          client,
          QUERIES.prs,
          { ...vars, branch: meta.defaultBranch, first: SCAN_CAPS.pageSize, after },
          PATHS.prs,
        );
        if (!r.ok) {
          warnings.add('prs_unavailable');
          transient = true;
          return false;
        }
        pages.push(r.page);
        if (!r.page.hasNextPage || r.page.endCursor === null) return false;
        after = r.page.endCursor;
        return true;
      }, false);
      if (!cont) break;
    }
    if (hit.budget && pages.length === 0) warnings.add('prs_unavailable');
    return pages;
  }

  /** The root commit with size stats, as JSON text, or null. */
  async function rootTask(): Promise<string | null> {
    if (total === null) return null;
    // Small repos: the root is on the (single, stats-bearing) commit page; found later.
    if (small) return null;
    return guarded(async () => {
      const after = total >= 2 ? `${meta.headSha} ${String(total - 2)}` : null;
      const r = await fetchPage(
        client,
        QUERIES.commits,
        { ...vars, head: meta.headSha, first: 1, after, withStats: true },
        PATHS.commits,
      );
      if (!r.ok || r.page.hadErrors) {
        transient = true;
        return null;
      }
      return rootFromContent(r.page.content);
    }, null);
  }

  /**
   * First-added dates of the AI config files at HEAD, and AI config files that were added and later
   * DELETED (the known paths not at HEAD that have a history): 2 small parsed calls, or null.
   */
  async function configHistoryTask(): Promise<ConfigHistoryEntry[] | null> {
    const present = configFilePaths({ rootFiles: meta.rootFiles ?? [], githubDir: meta.githubDir ?? [] }).slice(0, SCAN_CAPS.configHistory);
    const absent = CONFIG_FILE_RULES.map((r) => r.path).filter((p) => !present.includes(p));
    if (meta.rootFiles === null) return guarded(() => fetchConfigHistory(client, repo.owner, repo.name, meta.headSha, present, []), null);
    return guarded(() => fetchConfigHistory(client, repo.owner, repo.name, meta.headSha, present, absent), null);
  }

  try {
    const historyPromise = configHistoryTask().catch((e: unknown) => {
      if (e instanceof ScanAbort) throw e;
      return null;
    });
    const rootPromise = rootTask();
    const [commits, prPages] = await Promise.all([commitsTask(), prsTask()]);
    if (commits.error) {
      await rootPromise.catch(() => null);
      return fail(commits.error);
    }
    hit.commits = commits.hit;

    // Byte budget, in order: commits, PR list pages, PR own-commit batches.
    const configHistory = await historyPromise;
    const head = buildHead(meta, configHistory); // the fixed parts
    let size = encoder.encode(head).length + 4096;
    let sizeCapped = false;
    const fits = (bytes: number): boolean => {
      if (sizeCapped || size + bytes + 1 > SCAN_CAPS.maxBytes) {
        sizeCapped = true;
        return false;
      }
      size += bytes + 1;
      return true;
    };
    const commitPages = commits.pages.filter((p) => fits(p.bytes));
    const keptPrPages = prPages.filter((p) => fits(p.bytes));
    if (keptPrPages.length < prPages.length) hit.prs = true;
    const lastPrPage = prPages[prPages.length - 1];
    if (lastPrPage?.hasNextPage) hit.prs = true;
    repo.totalMergedPrs = prPages[0]?.totalCount ?? null;
    if (warnings.has('prs_unavailable') && prPages.length === 0) repo.totalMergedPrs = null;

    // PR own commits: squash/rebase-style PRs first, true merges last (their commits are on the branch).
    const prs = keptPrPages.flatMap((p) => readPrs(p.content));
    const ordered = [...prs.filter((p) => (p.mergeParents ?? 0) < 2), ...prs.filter((p) => (p.mergeParents ?? 0) >= 2)];
    const batches: PrInfo[][] = [];
    for (let i = 0; i < ordered.length; i += SCAN_CAPS.prCommitsBatch) {
      batches.push(ordered.slice(i, i + SCAN_CAPS.prCommitsBatch));
    }
    const batchPages = sizeCapped
      ? []
      : await mapLimit(batches, 6, (batch) =>
          guarded<PageResult | null>(
            () =>
              fetchPage(
                client,
                QUERIES.prCommits,
                { ids: batch.map((p) => p.id), perPr: SCAN_CAPS.commitsPerPr },
                PATHS.prCommits,
              ),
            null,
          ),
        );
    const prCommitParts: string[] = [];
    const seenPrs = new Set<number>();
    const capped: number[] = [];
    for (const r of batchPages) {
      if (r === null) continue;
      if (!r.ok) {
        transient = true;
        continue;
      }
      if (!fits(r.page.bytes)) continue;
      const info = readPrCommits(r.page.content);
      for (const n of info.numbers) seenPrs.add(n);
      capped.push(...info.capped);
      if (r.page.content !== '') prCommitParts.push(r.page.content);
    }
    hit.commitsPerPr = capped;
    if (prs.some((p) => !seenPrs.has(p.number))) warnings.add('pr_commits_partial');

    let root = await rootPromise;
    if (small && !hit.commits && !warnings.has('stats_unavailable')) {
      root = rootFromContent(commitPages[commitPages.length - 1]?.content ?? '');
    }
    if (root === null) warnings.add('root_commit_unavailable');

    if (sizeCapped) {
      hit.size = true;
      warnings.add('size_capped');
    }

    const limits: ScanLimits = {
      caps: {
        commits: SCAN_CAPS.commits,
        prs: SCAN_CAPS.prs,
        commitsPerPr: SCAN_CAPS.commitsPerPr,
        githubCalls: SCAN_CAPS.githubCalls,
        maxBytes: SCAN_CAPS.maxBytes,
      },
      hit,
      githubCalls: client.calls,
      points: client.points(),
      remaining: client.minRemaining,
      warnings: [...warnings],
    };
    const body =
      buildHead(meta, configHistory) + // again: repo.totalMergedPrs is known only now
      `"commits":[${join(commitPages.map((p) => p.content))}],` +
      `"rootCommit":${root ?? 'null'},` +
      `"prs":[${join(keptPrPages.map((p) => p.content))}],` +
      `"prCommits":[${join(prCommitParts)}],` +
      `"prsCursor":${JSON.stringify(keptPrPages.length === prPages.length && lastPrPage?.hasNextPage ? lastPrPage.endCursor : null)},` +
      `"limits":${JSON.stringify(limits)}}`;
    return {
      ok: true,
      body,
      calls: client.calls,
      nameWithOwner: repo.nameWithOwner,
      headSha: meta.headSha,
      cacheable: !transient,
    };
  } catch (e) {
    if (e instanceof ScanAbort) return fail(e.scanError);
    throw e;
  }

  function buildHead(m: Meta, configHistory: ConfigHistoryEntry[] | null): string {
    return (
      `{"requested":${JSON.stringify(m.requested)},` +
      `"schemaVersion":${String(SCAN_SCHEMA_VERSION)},` +
      `"fetchedAt":${JSON.stringify(new Date(client.nowMs()).toISOString())},` +
      `"repo":${JSON.stringify(m.repo)},` +
      `"rootFiles":${JSON.stringify(m.rootFiles ?? [])},` +
      `"githubDir":${JSON.stringify(m.githubDir ?? [])},` +
      `"gitignoreAi":${JSON.stringify(m.gitignoreAi)},` +
      `"configHistory":${JSON.stringify(configHistory)},`
    );
  }
}

/**
 * When each config file was first added: call 1 counts each path's commits (and gives the only
 * one when there is one); call 2 jumps to the oldest with the "<head sha> <count - 2>" cursor.
 * Paths travel as variables; the query text only holds alias numbers. Small responses: parsed.
 */
async function fetchConfigHistory(
  client: Client,
  owner: string,
  name: string,
  head: string,
  presentPaths: readonly string[],
  absentPaths: readonly string[],
): Promise<ConfigHistoryEntry[] | null> {
  const paths = [...presentPaths, ...absentPaths];
  if (paths.length === 0) return [];
  const isAbsent = new Set(absentPaths);
  const removed = new Map<string, { sha: string; date: string }>();
  const decls = paths.map((_, i) => `$p${String(i)}: String!`).join(', ');
  type Node = { oid: string; committedDate: string };
  type Hist = { totalCount?: number; nodes?: Node[] } | null;
  const read = async (query: string, variables: Record<string, unknown>): Promise<Record<string, Hist> | null> => {
    const r = await client.call(query, variables);
    if (!r.ok) return null;
    try {
      const json = JSON.parse(decoder.decode(r.bytes)) as { data?: { repository?: { object?: Record<string, Hist> | null } | null } };
      client.checkGraphqlErrors(json, r.headers);
      return json.data?.repository?.object ?? null;
    } catch (e) {
      if (e instanceof ScanAbort) throw e;
      return null;
    }
  };
  const vars: Record<string, unknown> = { owner, name, sha: head };
  paths.forEach((p, i) => (vars[`p${String(i)}`] = p));
  const first = await read(
    `query ProvablyConfigCounts($owner: String!, $name: String!, $sha: GitObjectID!, ${decls}) { repository(owner: $owner, name: $name) { object(oid: $sha) { ... on Commit { ${paths
      .map((_, i) => `h${String(i)}: history(path: $p${String(i)}, first: 1) { totalCount nodes { oid committedDate } }`)
      .join(' ')} } } } }`,
    vars,
  );
  if (!first) return null;
  const out = new Map<string, ConfigHistoryEntry>();
  const deeper: number[] = [];
  paths.forEach((p, i) => {
    const h = first[`h${String(i)}`];
    const n = h?.nodes?.[0];
    if (!h || !n) return;
    // Not at HEAD but with a history: the newest commit touching it removed it.
    if (isAbsent.has(p)) {
      if ((h.totalCount ?? 0) < 2) return;
      removed.set(p, { sha: n.oid, date: n.committedDate });
    }
    if ((h.totalCount ?? 0) <= 1) out.set(p, { path: p, sha: n.oid, date: n.committedDate });
    else deeper.push(i);
  });
  if (deeper.length > 0) {
    const v2: Record<string, unknown> = { owner, name, sha: head };
    for (const i of deeper) {
      v2[`p${String(i)}`] = paths[i];
      v2[`c${String(i)}`] = `${head} ${String((first[`h${String(i)}`]?.totalCount ?? 2) - 2)}`;
    }
    const decl2 = deeper.map((i) => `$p${String(i)}: String!, $c${String(i)}: String!`).join(', ');
    const second = await read(
      `query ProvablyConfigFirst($owner: String!, $name: String!, $sha: GitObjectID!, ${decl2}) { repository(owner: $owner, name: $name) { object(oid: $sha) { ... on Commit { ${deeper
        .map((i) => `h${String(i)}: history(path: $p${String(i)}, first: 1, after: $c${String(i)}) { nodes { oid committedDate } }`)
        .join(' ')} } } } }`,
      v2,
    );
    for (const i of deeper) {
      const n = second?.[`h${String(i)}`]?.nodes?.[0];
      const p = paths[i];
      if (n && p) out.set(p, { path: p, sha: n.oid, date: n.committedDate, ...(removed.has(p) ? { removed: removed.get(p) } : {}) });
    }
  }
  return paths.flatMap((p) => {
    const e = out.get(p);
    return e && (!isAbsent.has(p) || e.removed) ? [e] : [];
  });
}

/* ======================================================================================
 * Deeper scans: one history part (GET /api/scan/more)
 * ==================================================================================== */

export interface PartRequest {
  /** Canonical owner and name (from part 0's repo info). */
  owner: string;
  name: string;
  defaultBranch: string;
  head: string;
  /** 1..MORE_CAPS.maxPart. */
  part: number;
  /** Where this part's PR pages start; null = this part reads no PRs. '' = from the start (never used: part 0 read those). */
  prsCursor: string | null;
}

export type PartResult = { ok: true; body: string; cacheable: boolean } | { ok: false; status: number; error: ApiError };

/**
 * One history part: MORE_CAPS.commitPages pages of older commits (parallel: commit history
 * cursors are "<head sha> <offset - 1>"), then, if asked, MORE_CAPS.prPages pages of older
 * merged PRs and their own commits. At most 5 + 2 + 20 = 27 calls. Stops with token_low when
 * the token's points fall under MORE_CAPS.tokenReserve. Body: a ScanPart JSON (spliced, not parsed).
 */
export async function scanPart(session: ScanSession, req: PartRequest): Promise<PartResult> {
  const client = clientOf(session);
  const vars = { owner: req.owner, name: req.name };
  const offset0 = req.part * MORE_CAPS.commitPages * SCAN_CAPS.pageSize;
  const pageVars = (i: number) => ({
    ...vars,
    head: req.head,
    first: SCAN_CAPS.pageSize,
    after: `${req.head} ${String(offset0 + i * SCAN_CAPS.pageSize - 1)}`,
    withStats: false,
  });
  let transient = false;
  const lowToken = () => client.minRemaining !== null && client.minRemaining < MORE_CAPS.tokenReserve;
  try {
    // The first page alone: it also tells how many points the token has left.
    const first = await fetchPage(client, QUERIES.commits, pageVars(0), PATHS.commits);
    if (!first.ok) return fail(first.error);
    if (lowToken()) return fail({ code: 'token_low', message: MESSAGES.tokenLow });
    const pages: Page[] = [first.page];
    if (first.page.hasNextPage) {
      const rest = await Promise.all(
        Array.from({ length: MORE_CAPS.commitPages - 1 }, async (_, i) => {
          // One retry: big histories sometimes time out. A hole in the history would be silent.
          const r = await fetchPage(client, QUERIES.commits, pageVars(i + 1), PATHS.commits);
          return r.ok ? r : fetchPage(client, QUERIES.commits, pageVars(i + 1), PATHS.commits);
        }),
      );
      for (const r of rest) {
        if (!r.ok) return fail(r.error); // the browser keeps what it has and says GitHub did not answer
        pages.push(r.page);
        if (!r.page.hasNextPage) break;
      }
    }
    const last = pages[pages.length - 1];
    const commitsMore = pages.length === MORE_CAPS.commitPages && (last?.hasNextPage ?? false);

    // Older merged PRs, chained from the previous part's cursor.
    const prPages: Page[] = [];
    let prsCursor: string | null = null;
    if (req.prsCursor !== null && !lowToken()) {
      let after: string | null = req.prsCursor === '' ? null : req.prsCursor;
      for (let i = 0; i < MORE_CAPS.prPages; i++) {
        const r = await fetchPage(client, QUERIES.prs, { ...vars, branch: req.defaultBranch, first: SCAN_CAPS.pageSize, after }, PATHS.prs);
        if (!r.ok) {
          transient = true;
          break;
        }
        prPages.push(r.page);
        if (!r.page.hasNextPage || r.page.endCursor === null) {
          after = null;
          break;
        }
        after = r.page.endCursor;
      }
      prsCursor = after;
    }
    let size = 0;
    const fits = (bytes: number) => {
      if (size + bytes + 1 > SCAN_CAPS.maxBytes) return false;
      size += bytes + 1;
      return true;
    };
    const keptCommits = pages.filter((p) => fits(p.bytes));
    const keptPrs = prPages.filter((p) => fits(p.bytes));
    const prs = keptPrs.flatMap((p) => readPrs(p.content));
    const ordered = [...prs.filter((p) => (p.mergeParents ?? 0) < 2), ...prs.filter((p) => (p.mergeParents ?? 0) >= 2)];
    const batches: PrInfo[][] = [];
    for (let i = 0; i < ordered.length; i += SCAN_CAPS.prCommitsBatch) batches.push(ordered.slice(i, i + SCAN_CAPS.prCommitsBatch));
    const batchPages = lowToken()
      ? []
      : await mapLimit(batches, 6, (batch) =>
          fetchPage(client, QUERIES.prCommits, { ids: batch.map((p) => p.id), perPr: SCAN_CAPS.commitsPerPr }, PATHS.prCommits).catch(
            (e: unknown) => {
              if (e instanceof BudgetExhausted) return null;
              throw e;
            },
          ),
        );
    const prCommitParts: string[] = [];
    for (const r of batchPages) {
      if (r === null || !r.ok) {
        transient = true;
        continue;
      }
      if (r.page.content !== '' && fits(r.page.bytes)) prCommitParts.push(r.page.content);
    }
    const body =
      `{"part":${String(req.part)},` +
      `"commits":[${join(keptCommits.map((p) => p.content))}],` +
      `"prs":[${join(keptPrs.map((p) => p.content))}],` +
      `"prCommits":[${join(prCommitParts)}],` +
      `"commitsMore":${String(commitsMore && keptCommits.length === pages.length)},` +
      `"prsCursor":${JSON.stringify(prsCursor)},` +
      `"calls":${String(client.calls)},"points":${JSON.stringify(client.points())},"remaining":${JSON.stringify(client.minRemaining)}}`;
    return { ok: true, body, cacheable: !transient };
  } catch (e) {
    if (e instanceof ScanAbort) return fail(e.scanError);
    if (e instanceof BudgetExhausted) return fail({ code: 'upstream_error', message: MESSAGES.upstream });
    throw e;
  }
}

function join(parts: string[]): string {
  return parts.filter((p) => p !== '').join(',');
}

/** Find the root commit (no parents, with stats) in a commit page's nodes text. */
function rootFromContent(content: string): string | null {
  if (content === '') return null;
  let nodes: unknown;
  try {
    nodes = JSON.parse(`[${content}]`);
  } catch {
    return null;
  }
  if (!Array.isArray(nodes)) return null;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i] as { parents?: { totalCount?: number }; additions?: unknown } | null;
    if (n?.parents?.totalCount === 0 && typeof n.additions === 'number') return JSON.stringify(n);
  }
  return null;
}

/** The `{"requested":"...",` prefix that cached bodies are stored without. */
export function requestedPrefix(requested: string): string {
  return `{"requested":${JSON.stringify(requested)},`;
}

/** Meta + full scan in one go (at most SCAN_CAPS.githubCalls GitHub calls in total). */
export async function scanRepo(owner: string, name: string, deps: ScanDeps): Promise<ScanResult> {
  const session = createSession(deps);
  const m = await fetchMeta(session, owner, name);
  if (!m.ok) return m;
  return scanWithMeta(session, m.meta);
}

/** Config-file first-added dates for a script (scripts/estimate/adoption.ts), on a fresh session. */
export async function configHistoryFor(
  deps: ScanDeps,
  owner: string,
  name: string,
  head: string,
  paths: readonly string[],
): Promise<ConfigHistoryEntry[] | null> {
  return fetchConfigHistory(clientOf(createSession(deps)), owner, name, head, paths.slice(0, SCAN_CAPS.configHistory), []);
}
