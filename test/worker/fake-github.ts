/**
 * A fake GitHub GraphQL endpoint for Worker tests: answers Provably's four queries from an
 * in-memory repo, with hand-built responses shaped exactly like GitHub's (compact JSON, fields
 * in query order). No network.
 */
import type { CommitNode, PrCommitsNode, PullRequestNode, ScanData, TreeEntry } from '../../src/engine/types';

export interface FakeRepo {
  owner: string;
  name: string;
  nameWithOwner: string;
  isPrivate?: boolean;
  isEmpty?: boolean;
  isFork?: boolean;
  isArchived?: boolean;
  createdAt?: string;
  pushedAt?: string | null;
  defaultBranch: string | null;
  headSha: string;
  /** null = GitHub cannot count (meta with totalCount times out). */
  totalCommits: number | null;
  /** Newest first, with stats. */
  commits: CommitNode[];
  prs: PullRequestNode[];
  prCommits: PrCommitsNode[];
  rootFiles: TreeEntry[];
  githubDir: TreeEntry[] | null;
  aiNotesSha?: string | null;
}

export interface FakeCall {
  op: string;
  variables: Record<string, unknown>;
}

export type Override = (call: FakeCall, index: number) => Response | Promise<Response> | null | undefined;

export interface FakeOptions {
  /** Repo lookups by "owner/name" (lowercase) that resolve to this repo (renames). */
  aliases?: string[];
  /** Return a Response to replace the normal answer for a call (null = normal answer). */
  override?: Override;
  /** Pretty-print responses (forces the Worker's parse fallback). */
  pretty?: boolean;
  /**
   * Add a top-level "extensions" block after "data" in every 200 answer, as GitHub does for
   * deprecation warnings (seen on request/request's old PR ids).
   */
  extensions?: unknown;
}

function json(value: unknown, pretty = false, headers: Record<string, string> = {}): Response {
  return new Response(pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** Commit node in GraphQL field order; stats only when asked. */
export function commitOut(c: CommitNode, withStats: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {
    sha: c.sha,
    message: c.message,
    authoredDate: c.authoredDate,
    committedDate: c.committedDate,
    author: c.author,
    committer: c.committer,
    parents: { totalCount: c.parents.totalCount },
  };
  if (withStats) {
    out.additions = c.additions ?? 0;
    out.deletions = c.deletions ?? 0;
    out.changedFiles = c.changedFiles ?? null;
  }
  return out;
}

function baseCommit(c: CommitNode): Record<string, unknown> {
  return commitOut(c, false);
}

export function fakeGitHub(repo: FakeRepo, opts: FakeOptions = {}) {
  const calls: FakeCall[] = [];
  const names = new Set([repo.nameWithOwner.toLowerCase(), ...(opts.aliases ?? []).map((a) => a.toLowerCase())]);
  const tokens: string[] = [];
  const requestHeaders: Headers[] = [];

  function answer(call: FakeCall): Response {
    const v = call.variables;
    const known = names.has(`${String(v.owner)}/${String(v.name)}`.toLowerCase());
    switch (call.op) {
      case 'ProvablyMeta': {
        if (!known) {
          return json(
            { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve' }] },
            opts.pretty,
          );
        }
        const branch = repo.defaultBranch;
        let target: Record<string, unknown> | null = { oid: repo.headSha };
        // Counting a huge history times out; the error nulls the nearest nullable parent (target).
        const timedOut = v.withTotal === true && repo.totalCommits === null;
        if (v.withTotal === true && repo.totalCommits !== null) target.history = { totalCount: repo.totalCommits };
        target.tree = { entries: repo.rootFiles };
        target.githubDir = repo.githubDir ? { object: { entries: repo.githubDir } } : null;
        if (timedOut) target = null;
        return json(
          {
            data: {
              repository: {
                nameWithOwner: repo.nameWithOwner,
                name: repo.name,
                owner: { login: repo.owner },
                isPrivate: repo.isPrivate ?? false,
                isEmpty: repo.isEmpty ?? false,
                isFork: repo.isFork ?? false,
                isArchived: repo.isArchived ?? false,
                createdAt: repo.createdAt ?? '2026-01-01T00:00:00Z',
                pushedAt: repo.pushedAt ?? '2026-11-30T00:00:00Z',
                defaultBranchRef: branch === null ? null : { name: branch, target },
                aiNotes: repo.aiNotesSha ? { target: { oid: repo.aiNotesSha } } : null,
              },
            },
            ...(timedOut ? { errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout.' }] } : {}),
          },
          opts.pretty,
        );
      }
      case 'ProvablyCommits': {
        const after = v.after as string | null;
        const start = after === null ? 0 : Number(after.split(' ')[1]) + 1;
        const first = Number(v.first);
        const last = repo.commits[repo.commits.length - 1];
        // The root-commit cursor of a big repo points past our sample: answer with the root.
        const slice =
          start >= repo.commits.length && repo.totalCommits !== null && start === repo.totalCommits - 1 && last
            ? [last]
            : repo.commits.slice(start, start + first);
        const end = start + slice.length;
        const hasNextPage = repo.totalCommits !== null ? end < repo.totalCommits : end < repo.commits.length;
        return json(
          {
            data: {
              repository: {
                object: {
                  history: {
                    pageInfo: { hasNextPage, endCursor: slice.length ? `${repo.headSha} ${String(end - 1)}` : null },
                    nodes: slice.map((c) => commitOut(c, v.withStats === true)),
                  },
                },
              },
            },
          },
          opts.pretty,
        );
      }
      case 'ProvablyPrs': {
        const after = v.after as string | null;
        const start = after === null ? 0 : Number(after.slice(3)) + 1;
        const slice = repo.prs.slice(start, start + Number(v.first));
        const end = start + slice.length;
        return json(
          {
            data: {
              repository: {
                pullRequests: {
                  totalCount: repo.prs.length,
                  pageInfo: { hasNextPage: end < repo.prs.length, endCursor: slice.length ? `pr:${String(end - 1)}` : null },
                  nodes: slice.map((p) => ({
                    prId: p.prId,
                    number: p.number,
                    title: p.title,
                    body: p.body,
                    createdAt: p.createdAt,
                    mergedAt: p.mergedAt,
                    headRefName: p.headRefName,
                    author: p.author,
                    mergeCommit: p.mergeCommit ? baseCommit(p.mergeCommit) : null,
                  })),
                },
              },
            },
          },
          opts.pretty,
        );
      }
      case 'ProvablyPrCommits': {
        const ids = v.ids as string[];
        const perPr = Number(v.perPr);
        return json(
          {
            data: {
              nodes: ids.map((id) => {
                const pr = repo.prs.find((p) => p.prId === id);
                if (!pr) return null;
                const own = repo.prCommits.find((g) => g.number === pr.number);
                return {
                  number: pr.number,
                  commits: {
                    totalCount: own?.commits.totalCount ?? 0,
                    nodes: (own?.commits.nodes ?? []).slice(0, perPr).map((e) => ({ commit: baseCommit(e.commit) })),
                  },
                };
              }),
            },
          },
          opts.pretty,
        );
      }
      default:
        return new Response('unknown query', { status: 400 });
    }
  }

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    void input;
    const sent = new Headers(init?.headers);
    requestHeaders.push(sent);
    tokens.push(sent.get('authorization') ?? '');
    const body = JSON.parse(init?.body as string) as { query: string; variables: Record<string, unknown> };
    const op = /query\s+(\w+)/.exec(body.query)?.[1] ?? '';
    const call: FakeCall = { op, variables: body.variables };
    calls.push(call);
    const o = await opts.override?.(call, calls.length - 1);
    if (o) return o;
    const res = answer(call);
    if (opts.extensions === undefined || res.status !== 200) return res;
    const text = await res.text();
    return new Response(text.replace(/}s*$/, `,"extensions":${JSON.stringify(opts.extensions)}}`), {
      status: 200,
      headers: res.headers,
    });
  };

  return { fetch: fetchFn, calls, tokens, requestHeaders };
}

/** Build a FakeRepo from a ScanData fixture (the fixture is then what a scan should return). */
export function repoFromScan(scan: ScanData): FakeRepo {
  return {
    owner: scan.repo.owner,
    name: scan.repo.name,
    nameWithOwner: scan.repo.nameWithOwner,
    isFork: scan.repo.isFork,
    isArchived: scan.repo.isArchived,
    createdAt: scan.repo.createdAt,
    pushedAt: scan.repo.pushedAt,
    defaultBranch: scan.repo.defaultBranch,
    headSha: scan.repo.headSha ?? '',
    totalCommits: scan.repo.totalCommits,
    commits: scan.commits,
    prs: scan.prs,
    prCommits: scan.prCommits,
    rootFiles: scan.rootFiles,
    githubDir: scan.githubDir.length ? scan.githubDir : null,
    aiNotesSha: scan.repo.aiNotesRef?.sha ?? null,
  };
}

const actor = { name: 'Dev Person', email: 'dev@example.com', user: { login: 'dev-person' } };

/** A big synthetic repo: `commits` commits, `prs` squash-merged PRs with `perPr` own commits each. */
export function bigRepo(opts: { commits: number; total: number | null; prs: number; perPr: number; bodyBytes?: number }): FakeRepo {
  const commits: CommitNode[] = [];
  for (let i = 0; i < opts.commits; i++) {
    const n = opts.commits - i;
    commits.push({
      sha: `c${String(n).padStart(39, '0')}`,
      message: `Change ${String(n)}`,
      authoredDate: '2026-06-01T00:00:00Z',
      committedDate: '2026-06-01T00:00:00Z',
      author: actor,
      committer: actor,
      parents: { totalCount: n === 1 ? 0 : 1 },
      additions: 10,
      deletions: 2,
      changedFiles: 1,
    });
  }
  const body = 'x'.repeat(opts.bodyBytes ?? 20);
  const prs: PullRequestNode[] = [];
  const prCommits: PrCommitsNode[] = [];
  for (let i = 0; i < opts.prs; i++) {
    const number = opts.prs - i;
    const mc = commits[i % Math.max(1, commits.length)];
    prs.push({
      prId: `PR_${String(number)}`,
      number,
      title: `PR ${String(number)}`,
      body,
      createdAt: '2026-06-01T00:00:00Z',
      mergedAt: '2026-06-01T00:00:00Z',
      headRefName: `branch-${String(number)}`,
      author: { __typename: 'User', login: 'dev-person' },
      mergeCommit: mc ? { ...mc, message: `PR ${String(number)} (#${String(number)})` } : null,
    });
    const nodes = [];
    for (let k = 0; k < opts.perPr; k++) {
      nodes.push({ commit: { ...(mc as CommitNode), sha: `p${String(number)}x${String(k)}`.padEnd(40, '0') } });
    }
    prCommits.push({ number, commits: { totalCount: opts.perPr, nodes } });
  }
  return {
    owner: 'big-org',
    name: 'big',
    nameWithOwner: 'big-org/big',
    defaultBranch: 'main',
    headSha: commits[0]?.sha ?? 'c0',
    totalCommits: opts.total,
    commits,
    prs,
    prCommits,
    rootFiles: [{ name: 'README.md', type: 'blob' }],
    githubDir: null,
  };
}
