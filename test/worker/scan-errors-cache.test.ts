import { describe, expect, it } from 'vitest';
import type { ApiError, ScanData } from '../../src/engine/types';
import { SCAN_CACHE, scanCacheKey, type ScanCacheMetadata } from '../../src/worker/env';
import { bigRepo, fakeGitHub, repoFromScan, type FakeOptions, type FakeRepo } from './fake-github';
import { harness, loadScan, NOW, TOKEN } from './helpers';

const sample = () => repoFromScan(loadScan('sample-scan.json'));
const SCAN = '/api/scan?repo=';

function setup(repo: FakeRepo = sample(), opts: FakeOptions = {}, h: Parameters<typeof harness>[0] = {}) {
  const gh = fakeGitHub(repo, opts);
  return { gh, ...harness({ fetch: gh.fetch, ...h }) };
}

async function error(res: Response) {
  const text = await res.text();
  return { text, body: JSON.parse(text) as ApiError };
}

describe('/api/scan errors', () => {
  it('invalid input -> 400 invalid_input, no GitHub call', async () => {
    const { gh, get } = setup();
    for (const q of ['', 'just-one-part', 'https://gitlab.com/a/b', 'a/b/c']) {
      const res = await get(SCAN + encodeURIComponent(q));
      expect(res.status).toBe(400);
      expect((await error(res)).body.error.code).toBe('invalid_input');
    }
    expect(gh.calls).toHaveLength(0);
  });

  it('missing repo -> 404 not_found_or_private, saying the two cannot be told apart', async () => {
    const { get } = setup();
    const res = await get(`${SCAN}nobody/nothing`);
    expect(res.status).toBe(404);
    const { body } = await error(res);
    expect(body.error.code).toBe('not_found_or_private');
    expect(body.error.message).toMatch(/private/);
    expect(body.error.message).toMatch(/same answer/);
  });

  it('private repo the token can see -> the same 404 (Provably only reports on public repos)', async () => {
    const { get } = setup({ ...sample(), isPrivate: true });
    const res = await get(`${SCAN}example-org/widget`);
    expect(res.status).toBe(404);
    expect((await error(res)).body.error.code).toBe('not_found_or_private');
  });

  it('renamed repo -> 200 with the canonical nameWithOwner, cached under the canonical key', async () => {
    const { get, kv } = setup(sample(), { aliases: ['old-org/old-name'] });
    const res = await get(`${SCAN}Old-Org/Old-Name`);
    expect(res.status).toBe(200);
    const scan = await res.json<ScanData>();
    expect(scan.requested).toBe('Old-Org/Old-Name');
    expect(scan.repo.nameWithOwner).toBe('example-org/widget');
    expect(kv.keys()).toEqual([scanCacheKey('example-org/widget')]);
  });

  it('empty repo -> 422 empty_repo', async () => {
    for (const repo of [{ ...sample(), isEmpty: true }, { ...sample(), defaultBranch: null }]) {
      const { get } = setup(repo);
      const res = await get(`${SCAN}example-org/widget`);
      expect(res.status).toBe(422);
      expect((await error(res)).body.error.code).toBe('empty_repo');
    }
  });

  it('GitHub primary rate limit -> 503 github_rate_limited with retryAfterSeconds and Retry-After', async () => {
    const reset = String(NOW / 1000 + 600);
    const { get } = setup(sample(), {
      override: () =>
        new Response('{"message":"API rate limit exceeded"}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset },
        }),
    });
    const res = await get(`${SCAN}example-org/widget`);
    expect(res.status).toBe(503);
    const { body } = await error(res);
    expect(body.error.code).toBe('github_rate_limited');
    expect(body.error.retryAfterSeconds).toBe(600);
    expect(res.headers.get('retry-after')).toBe('600');
  });

  it('GraphQL RATE_LIMITED error in a 200, mid-scan -> 503 github_rate_limited, nothing cached', async () => {
    const { get, kv } = setup(sample(), {
      override: (call) =>
        call.op === 'ProvablyPrs'
          ? new Response('{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}', {
              status: 200,
              headers: { 'x-ratelimit-reset': String(NOW / 1000 + 120) },
            })
          : null,
    });
    const res = await get(`${SCAN}example-org/widget`);
    expect(res.status).toBe(503);
    expect((await error(res)).body.error.retryAfterSeconds).toBe(120);
    expect(kv.puts).toBe(0);
  });

  it('secondary rate limit (403 + retry-after) -> 503 github_rate_limited', async () => {
    const { get } = setup(sample(), {
      override: () => new Response('You have exceeded a secondary rate limit', { status: 403, headers: { 'retry-after': '45' } }),
    });
    const res = await get(`${SCAN}example-org/widget`);
    expect((await error(res)).body.error).toMatchObject({ code: 'github_rate_limited', retryAfterSeconds: 45 });
  });

  it('GitHub 5xx -> 502 upstream_error; 502/504 or a timeout -> 504 upstream_timeout; never the upstream body', async () => {
    const cases: Array<[() => Response | Promise<Response>, number, string]> = [
      [() => new Response('SECRET-UPSTREAM-DETAIL', { status: 500 }), 502, 'upstream_error'],
      [() => new Response('SECRET-UPSTREAM-DETAIL', { status: 502 }), 504, 'upstream_timeout'],
      [() => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })), 504, 'upstream_timeout'],
      [() => Promise.reject(new TypeError('network SECRET-UPSTREAM-DETAIL')), 502, 'upstream_error'],
    ];
    for (const [respond, status, code] of cases) {
      const { get } = setup(sample(), { override: respond });
      const res = await get(`${SCAN}example-org/widget`);
      expect(res.status).toBe(status);
      const { text, body } = await error(res);
      expect(body.error.code).toBe(code);
      expect(text).not.toContain('SECRET-UPSTREAM-DETAIL');
      expect(text).not.toContain(TOKEN);
    }
  });

  it('a rejected token (401) or no token -> 503 server_not_configured, token never echoed', async () => {
    const a = setup(sample(), { override: () => new Response('Bad credentials', { status: 401 }) });
    const ra = await a.get(`${SCAN}example-org/widget`);
    expect(ra.status).toBe(503);
    const ea = await error(ra);
    expect(ea.body.error.code).toBe('server_not_configured');
    expect(ea.text).not.toContain(TOKEN);

    const b = setup(sample(), {}, { token: null });
    const rb = await b.get(`${SCAN}example-org/widget`);
    expect((await error(rb)).body.error.code).toBe('server_not_configured');
    expect(b.gh.calls).toHaveLength(0);
  });
});

describe('/api/scan KV cache', () => {
  it('miss stores once (TTL, HEAD sha in metadata); a hit streams the same bytes with only 1 GitHub call', async () => {
    const { get, kv, gh } = setup();
    const r1 = await get(`${SCAN}example-org/widget`);
    expect(r1.headers.get('x-provably-cache')).toBe('miss');
    const t1 = await r1.text();
    expect(kv.puts).toBe(1);
    const stored = kv.peek(scanCacheKey('example-org/widget'));
    expect((stored?.metadata as ScanCacheMetadata).headSha).toBe('a000000000000000000000000000000000000006');
    expect(stored?.expiresAt).toBe(NOW + SCAN_CACHE.ttlSeconds * 1000);
    expect(stored?.text.startsWith('"schemaVersion"')).toBe(true); // stored without `requested`

    const before = gh.calls.length;
    const r2 = await get(`${SCAN}Example-Org/Widget`);
    expect(r2.headers.get('x-provably-cache')).toBe('hit');
    expect(gh.calls.length - before).toBe(1);
    const t2 = await r2.text();
    const s2 = JSON.parse(t2) as ScanData;
    expect(s2.requested).toBe('Example-Org/Widget'); // this visitor's spelling, not the first one's
    expect(t2.replace('"Example-Org/Widget"', '"example-org/widget"')).toBe(t1);
    expect(kv.puts).toBe(1); // write only on miss
  });

  it('a new HEAD means rescan and overwrite', async () => {
    const repo = sample();
    const { get, kv } = setup(repo);
    await get(`${SCAN}example-org/widget`);
    repo.headSha = 'f'.repeat(40);
    const r = await get(`${SCAN}example-org/widget`);
    expect(r.headers.get('x-provably-cache')).toBe('miss');
    expect(kv.puts).toBe(2);
    expect((kv.peek(scanCacheKey('example-org/widget'))?.metadata as ScanCacheMetadata).headSha).toBe('f'.repeat(40));
  });

  it('bodies over the cache size limit are served but not stored (bypass)', async () => {
    const repo = bigRepo({ commits: 20, total: 20, prs: 100, perPr: 1, bodyBytes: 60_000 });
    const { get, kv } = setup(repo);
    const r = await get(`${SCAN}big-org/big`);
    expect(r.status).toBe(200);
    expect(r.headers.get('x-provably-cache')).toBe('bypass');
    expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(SCAN_CACHE.maxBytes);
    expect(kv.puts).toBe(0);
  });

  it('partial scans (a call failed) are served but not cached', async () => {
    const { get, kv } = setup(sample(), { override: (c) => (c.op === 'ProvablyPrs' ? new Response('', { status: 500 }) : null) });
    const r = await get(`${SCAN}example-org/widget`);
    expect(r.status).toBe(200);
    expect(r.headers.get('x-provably-cache')).toBe('bypass');
    expect(kv.puts).toBe(0);
  });

  it('KV failures never break a scan', async () => {
    const broken = {
      getWithMetadata: () => Promise.reject(new Error('kv down')),
      get: () => Promise.reject(new Error('kv down')),
      put: () => Promise.reject(new Error('kv down')),
    } as unknown as KVNamespace;
    const a = setup(sample(), {}, { env: { REPORTS: broken } });
    const ra = await a.get(`${SCAN}example-org/widget`);
    expect(ra.status).toBe(200);
    expect(ra.headers.get('x-provably-cache')).toBe('bypass');

    // Reads work, writes fail: still 200.
    const writeFails = { ...a.kv, getWithMetadata: () => Promise.resolve({ value: null, metadata: null }), put: () => Promise.reject(new Error('quota')) } as unknown as KVNamespace;
    const b = setup(sample(), {}, { env: { REPORTS: writeFails } });
    const rb = await b.get(`${SCAN}example-org/widget`);
    expect(rb.status).toBe(200);
    expect(JSON.parse(await rb.text())).toHaveProperty('commits');
  });
});

describe('/api/scan per-visitor limits', () => {
  it('in-memory fallback: the 11th request in a minute gets 429 rate_limited', async () => {
    const { get } = setup();
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < 10; i++) expect((await get(`${SCAN}example-org/widget`, ip)).status).toBe(200);
    const res = await get(`${SCAN}example-org/widget`, ip);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect((await error(res)).body.error.code).toBe('rate_limited');
    // Another visitor is unaffected.
    expect((await get(`${SCAN}example-org/widget`, { 'cf-connecting-ip': '203.0.113.10' })).status).toBe(200);
  });

  it('cache misses have a stricter limit (3 a minute)', async () => {
    const noStore = { getWithMetadata: () => Promise.resolve({ value: null, metadata: null }), put: () => Promise.resolve() } as unknown as KVNamespace;
    const { get } = setup(sample(), {}, { env: { REPORTS: noStore } });
    for (let i = 0; i < 3; i++) expect((await get(`${SCAN}example-org/widget`)).status).toBe(200);
    expect((await get(`${SCAN}example-org/widget`)).status).toBe(429);
  });

  it('uses the Rate Limiting binding when present', async () => {
    const keys: string[] = [];
    const limiter = { limit: ({ key }: { key: string }) => (keys.push(key), Promise.resolve({ success: false })) };
    const { get, gh } = setup(sample(), {}, { env: { SCAN_LIMITER: limiter } });
    const res = await get(`${SCAN}example-org/widget`, { 'cf-connecting-ip': '198.51.100.7' });
    expect(res.status).toBe(429);
    expect(keys).toEqual(['198.51.100.7']);
    expect(gh.calls).toHaveLength(0);
  });
});
