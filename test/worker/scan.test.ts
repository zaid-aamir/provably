import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCAN_CAPS, type ScanData } from '../../src/engine/types';
import { readPrCommits, readPrs, scanRepo, trySplice, type ScanDeps } from '../../src/worker/scan';
import { handleRequest } from '../../src/worker/index';
import type { Env } from '../../src/worker/env';
import { bigRepo, fakeGitHub, repoFromScan, type FakeOptions, type FakeRepo } from './fake-github';

const NOW = Date.parse('2026-12-04T10:00:00Z');
const TOKEN = 'test-token-not-real';

function load(name: string): ScanData {
  return JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as ScanData;
}

function deps(f: typeof fetch): ScanDeps {
  return { token: TOKEN, fetch: f, now: () => NOW };
}

async function scan(repo: FakeRepo, owner: string, name: string, opts?: FakeOptions) {
  const gh = fakeGitHub(repo, opts);
  const result = await scanRepo(owner, name, deps(gh.fetch));
  return { gh, result };
}

function parse(result: Awaited<ReturnType<typeof scanRepo>>): ScanData {
  if (!result.ok) throw new Error(`scan failed: ${result.error.error.code}`);
  return JSON.parse(result.body) as ScanData;
}

/** Compare a scan with a fixture, ignoring what legitimately differs. */
function comparable(s: ScanData) {
  return {
    ...s,
    fetchedAt: '',
    prCommits: [...s.prCommits].sort((a, b) => a.number - b.number),
    limits: { ...s.limits, githubCalls: 0 },
  };
}

describe('scanRepo: shape', () => {
  it('rebuilds the sample fixture exactly from GitHub-shaped responses (renamed repo, small repo with stats)', async () => {
    const fixture = load('sample-scan.json');
    const { gh, result } = await scan(repoFromScan(fixture), 'Example-Org', 'widget-old', { aliases: ['example-org/widget-old'] });
    const out = parse(result);
    expect(Object.keys(out)[0]).toBe('requested');
    expect(out.requested).toBe('Example-Org/widget-old');
    expect(out.repo.nameWithOwner).toBe('example-org/widget');
    expect(out.fetchedAt).toBe(new Date(NOW).toISOString());
    expect(comparable(out)).toEqual(comparable(fixture));
    if (result.ok) {
      expect(result.calls).toBe(gh.calls.length);
      expect(result.nameWithOwner).toBe('example-org/widget');
      expect(result.cacheable).toBe(true);
    }
    expect(out.limits.githubCalls).toBe(gh.calls.length);
    // Follow-up calls use the canonical name.
    expect(gh.calls.slice(1).every((c) => c.op === 'ProvablyPrCommits' || c.variables.name === 'widget')).toBe(true);
  });

  it('rebuilds the merge-styles fixture', async () => {
    const fixture = load('merge-styles-scan.json');
    const repo = repoFromScan(fixture);
    const [owner, name] = fixture.requested.split('/') as [string, string];
    const { result } = await scan(repo, owner, name, { aliases: [fixture.requested] });
    const out = parse(result);
    // This fixture uses a tiny commit cap (6 of 10), which a real scan cannot reproduce: compare the data.
    const pick = (s: ScanData) => {
      const c = comparable(s);
      return { repo: c.repo, rootFiles: c.rootFiles, githubDir: c.githubDir, commits: c.commits, prs: c.prs, prCommits: c.prCommits };
    };
    expect(pick(out)).toEqual(pick(fixture));
  });

  it('sends every value as a GraphQL variable and the token only in the Authorization header', async () => {
    const fixture = load('sample-scan.json');
    const { gh } = await scan(repoFromScan(fixture), 'example-org', 'widget');
    expect(gh.tokens.every((t) => t === `bearer ${TOKEN}`)).toBe(true);
    const ops = gh.calls.map((c) => c.op);
    expect(ops[0]).toBe('ProvablyMeta');
    expect(ops).toContain('ProvablyCommits');
    expect(ops).toContain('ProvablyPrs');
    expect(ops).toContain('ProvablyPrCommits');
    const prs = gh.calls.find((c) => c.op === 'ProvablyPrs');
    expect(prs?.variables).toMatchObject({ owner: 'example-org', name: 'widget', branch: 'main', first: 100 });
  });

  it('gives the same result when GitHub pretty-prints (parse fallback)', async () => {
    const fixture = load('sample-scan.json');
    const a = parse((await scan(repoFromScan(fixture), 'example-org', 'widget')).result);
    const b = parse((await scan(repoFromScan(fixture), 'example-org', 'widget', { pretty: true })).result);
    expect(comparable(b)).toEqual(comparable(a));
  });

  it('drops null nodes from a page with errors (fallback) and keeps the rest', async () => {
    const fixture = load('sample-scan.json');
    const repo = repoFromScan(fixture);
    const { result } = await scan(repo, 'example-org', 'widget', {
      override: (call) => {
        if (call.op !== 'ProvablyPrs') return null;
        return new Response(
          JSON.stringify({
            data: { repository: { pullRequests: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: 'x' }, nodes: [null] } } },
            errors: [{ message: 'Something went wrong' }],
          }),
          { status: 200 },
        );
      },
    });
    const out = parse(result);
    expect(out.prs).toEqual([]);
    expect(out.repo.totalMergedPrs).toBe(1);
  });
});

describe('scanRepo: budget and caps', () => {
  it('uses at most 40 GitHub calls in the worst case (big repo, 200+ PRs, meta retry)', async () => {
    const repo = bigRepo({ commits: 600, total: 100_000, prs: 250, perPr: 60 });
    let first = true;
    const { gh, result } = await scan(repo, 'big-org', 'big', {
      override: (call) => {
        if (call.op === 'ProvablyMeta' && first) {
          first = false;
          return new Response('bad gateway', { status: 502 });
        }
        return null;
      },
    });
    const out = parse(result);
    console.log(gh.calls.filter((c) => c.op === 'ProvablyCommits').map((c) => JSON.stringify(c.variables)).join('\n'), out.commits.length);
    expect(gh.calls.length).toBeLessThanOrEqual(SCAN_CAPS.githubCalls);
    // 2 meta + 5 commit pages + 2 PR pages + 1 config history (deleted AI config files) + 20 batches.
    // The meta retry drops the history count, so there is no root-commit call on this path.
    expect(gh.calls.length).toBe(30);
    expect(out.limits.githubCalls).toBe(gh.calls.length);
    expect(out.commits).toHaveLength(500);
    expect(out.prs).toHaveLength(200);
    expect(out.prCommits).toHaveLength(200);
    expect(out.prCommits.every((g) => g.commits.nodes.length === 50)).toBe(true);
    expect(out.limits.hit.commits).toBe(true);
    expect(out.limits.hit.prs).toBe(true);
    expect(out.limits.hit.commitsPerPr).toHaveLength(200);
    expect(out.limits.hit.budget).toBe(false);
    expect(out.rootCommit).toBeNull();
    expect(out.limits.warnings).toEqual(expect.arrayContaining(['total_unknown', 'root_commit_unavailable']));
    expect(out.repo.totalMergedPrs).toBe(250);
  });

  it('worst case without a meta retry also stays under 40 calls and fetches the root commit with stats', async () => {
    const repo = bigRepo({ commits: 600, total: 100_000, prs: 250, perPr: 60 });
    const { gh, result } = await scan(repo, 'big-org', 'big');
    const out = parse(result);
    expect(gh.calls.length).toBe(30); // 1 meta + 5 commit pages + 2 PR pages + 1 root + 1 config history + 20 batches
    expect(out.rootCommit?.parents.totalCount).toBe(0);
    // Big repo: stats only on the root commit.
    expect(out.commits[0]?.additions).toBeUndefined();
    expect(out.rootCommit?.additions).toBe(10);
    expect(out.limits.warnings).toEqual([]);
  });

  it('a small repo whose stats page errors is re-fetched without stats (stats_unavailable)', async () => {
    const repo = bigRepo({ commits: 40, total: 40, prs: 0, perPr: 0 });
    const { gh, result } = await scan(repo, 'big-org', 'big', {
      override: (call) =>
        call.op === 'ProvablyCommits' && call.variables.withStats === true ? new Response('', { status: 502 }) : null,
    });
    const out = parse(result);
    expect(out.commits).toHaveLength(40);
    expect(out.limits.warnings).toContain('stats_unavailable');
    expect(out.limits.warnings).toContain('root_commit_unavailable');
    expect(out.rootCommit).toBeNull();
    expect(gh.calls.length).toBeLessThanOrEqual(SCAN_CAPS.githubCalls);
  });

  it('marks total_unknown when GitHub cannot count the history, and skips the root commit', async () => {
    const repo = bigRepo({ commits: 150, total: null, prs: 0, perPr: 0 });
    const out = parse((await scan(repo, 'big-org', 'big')).result);
    expect(out.repo.totalCommits).toBeNull();
    expect(out.limits.warnings).toEqual(expect.arrayContaining(['total_unknown', 'root_commit_unavailable']));
    expect(out.commits).toHaveLength(150);
  });

  it('stops adding pages at the byte budget (size_capped), never cutting inside a page', async () => {
    const repo = bigRepo({ commits: 50, total: 50, prs: 200, perPr: 1, bodyBytes: 60_000 });
    const out = parse((await scan(repo, 'big-org', 'big')).result);
    expect(out.limits.hit.size).toBe(true);
    expect(out.limits.warnings).toContain('size_capped');
    expect(out.prs).toHaveLength(100); // page 2 left out whole
    expect(out.limits.hit.prs).toBe(true);
  });

  it('a later commit page failing gives commits_partial and an uncacheable scan', async () => {
    const repo = bigRepo({ commits: 300, total: 300, prs: 0, perPr: 0 });
    const { result } = await scan(repo, 'big-org', 'big', {
      override: (call) => (call.op === 'ProvablyCommits' && call.variables.after !== null && call.variables.first === 100 ? new Response('', { status: 500 }) : null),
    });
    const out = parse(result);
    expect(out.commits).toHaveLength(100);
    expect(out.limits.warnings).toContain('commits_partial');
    expect(result.ok && result.cacheable).toBe(false);
  });

  it('a failed PR list gives prs_unavailable and totalMergedPrs null', async () => {
    const fixture = load('sample-scan.json');
    const { result } = await scan(repoFromScan(fixture), 'example-org', 'widget', {
      override: (call) => (call.op === 'ProvablyPrs' ? new Response('', { status: 500 }) : null),
    });
    const out = parse(result);
    expect(out.prs).toEqual([]);
    expect(out.prCommits).toEqual([]);
    expect(out.repo.totalMergedPrs).toBeNull();
    expect(out.limits.warnings).toContain('prs_unavailable');
  });
});

describe('real-data regression: GitHub "extensions" after "data" (request/request)', () => {
  // Saved, trimmed copy of a real PR-commits response for request/request (people pseudonymized).
  // GitHub appended deprecation warnings for old PR ids after "data"; the response tail "}]}}"
  // fooled the ending check, so the splice ran into the warnings and produced invalid JSON.
  const raw = readFileSync('test/fixtures/github/request-request-pr-commits-extensions.json');
  const extensions = (JSON.parse(raw.toString('utf8')) as { extensions: unknown }).extensions;

  it('does not splice a page that has an "extensions" block', () => {
    expect(trySplice(new Uint8Array(raw), 2)).toBeNull();
  });

  it('still produces valid ScanData when every GitHub response carries extensions', async () => {
    const fixture = load('sample-scan.json');
    const { result } = await scan(repoFromScan(fixture), 'example-org', 'widget', { extensions });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const out = JSON.parse(result.body) as ScanData; // threw before the fix
    expect(comparable(out)).toEqual(comparable({ ...fixture, requested: 'example-org/widget' }));
  });

  it('asks GitHub for new-style ids so old repos do not trigger the warnings', async () => {
    const { gh } = await scan(repoFromScan(load('sample-scan.json')), 'example-org', 'widget');
    expect(gh.requestHeaders.length).toBeGreaterThan(0);
    expect(gh.requestHeaders.every((h) => h.get('x-github-next-global-id') === '1')).toBe(true);
  });
});

describe('splicing helpers', () => {
  const enc = new TextEncoder();
  it('cuts nodes out of raw bytes, including non-ASCII text', () => {
    const text = JSON.stringify({ data: { nodes: [{ number: 1, t: 'héllo 🤖' }, { number: 2 }] } });
    const page = trySplice(enc.encode(text), 2);
    expect(page?.content).toBe('{"number":1,"t":"héllo 🤖"},{"number":2}');
    expect(page?.bytes).toBe(enc.encode(page?.content ?? '').length);
  });

  it('refuses pages with errors, nulls or an unexpected ending', () => {
    expect(trySplice(enc.encode('{"errors":[{"message":"x"}]}'), 2)).toBeNull();
    expect(trySplice(enc.encode('{"data":{"nodes":[{"a":1},null]}}'), 2)).toBeNull();
    expect(trySplice(enc.encode('{"data":{"nodes":[{"a":1}]},"errors":[{"m":1}]}'), 2)).toBeNull();
  });

  it('reads PR ids, numbers and merge parents from text without parsing', () => {
    const content = [
      '{"prId":"PR_a","number":5,"body":"{\\"prId\\":\\"fake\\"","mergeCommit":{"sha":"x","parents":{"totalCount":2}}}',
      '{"prId":"PR_b","number":4,"body":"","mergeCommit":null}',
    ].join(',');
    expect(readPrs(content)).toEqual([
      { id: 'PR_a', number: 5, mergeParents: 2 },
      { id: 'PR_b', number: 4, mergeParents: null },
    ]);
    expect(readPrCommits('{"number":5,"commits":{"totalCount":70,"nodes":[]}},{"number":4,"commits":{"totalCount":1,"nodes":[]}}')).toEqual({
      numbers: [5, 4],
      capped: [5],
    });
  });
});

describe('GET /api/scan route', () => {
  it('accepts a full GitHub URL and returns ScanData JSON', async () => {
    const fixture = load('sample-scan.json');
    const gh = fakeGitHub(repoFromScan(fixture));
    const env = { GITHUB_TOKEN: TOKEN } as unknown as Env;
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const url = `http://localhost/api/scan?repo=${encodeURIComponent('https://github.com/example-org/widget/tree/main/src')}`;
    const res = await handleRequest(new Request(url), env, ctx, { fetch: gh.fetch, now: () => NOW });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json<ScanData>();
    expect(body.requested).toBe('example-org/widget');
    expect(body.commits).toHaveLength(fixture.commits.length);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });
});
