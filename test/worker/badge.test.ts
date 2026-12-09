import { describe, expect, it, vi } from 'vitest';
import type { Report, ScanData, ShieldsEndpointBadge } from '../../src/engine/types';
import { BADGE_CACHE, badgeCacheKey, scanCacheKey } from '../../src/worker/env';
import { badgeFromReport } from '../../src/worker/badge';
import { fakeGitHub, repoFromScan } from './fake-github';
import { harness, loadScan, NOW, reportWith } from './helpers';

const sample = () => repoFromScan(loadScan('sample-scan.json'));

function setup(analyze: (s: ScanData) => Report = () => reportWith(2, 6), token?: string | null) {
  const gh = fakeGitHub(sample());
  const spy = vi.fn(analyze);
  return { gh, analyze: spy, ...harness({ fetch: gh.fetch, analyze: spy, token }) };
}

async function badge(res: Response): Promise<ShieldsEndpointBadge> {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/json');
  return res.json<ShieldsEndpointBadge>();
}

describe('/badge/:owner/:repo', () => {
  it('no cached scan: starts a background scan, answers a short-lived "scanning" badge, then the verdict', async () => {
    const { get, kv, analyze } = setup();
    const first = await badge(await get('/badge/example-org/widget'));
    expect(first).toMatchObject({ schemaVersion: 1, label: 'provably' });
    expect(first.message).toMatch(/scanning/);
    expect(first.cacheSeconds).toBe(300);
    expect(kv.keys()).toContain(scanCacheKey('example-org/widget')); // the scan was cached
    expect(kv.keys()).not.toContain(badgeCacheKey('example-org/widget')); // "scanning" is not stored

    const second = await badge(await get('/badge/example-org/widget'));
    expect(second).toEqual({ schemaVersion: 1, label: 'provably', message: 'likely AI-built', color: 'blueviolet', cacheSeconds: 3600 });
    expect(analyze).toHaveBeenCalledTimes(1);
    const scanArg = analyze.mock.calls[0]?.[0];
    expect(scanArg?.repo.nameWithOwner).toBe('example-org/widget');
    expect(scanArg?.requested).toBe('example-org/widget');

    // Stored for 24 h: the engine does not run again.
    const stored = kv.peek(badgeCacheKey('example-org/widget'));
    expect(stored?.expiresAt).toBe(NOW + BADGE_CACHE.ttlSeconds * 1000);
    const third = await badge(await get('/badge/Example-Org/Widget'));
    expect(third.message).toBe('likely AI-built');
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('never takes a result from the client', async () => {
    const { get } = setup();
    await get('/badge/example-org/widget');
    const b = await badge(await get('/badge/example-org/widget?message=likely%20human-built&verdict=likely-human'));
    expect(b.message).toBe('likely AI-built');
  });

  it('cached scan above the CPU-safe size -> "view report", without running the engine', async () => {
    const { get, kv, analyze } = setup();
    await kv.put(scanCacheKey('example-org/widget'), '"schemaVersion":1}', {
      metadata: { headSha: 'x', bytes: BADGE_CACHE.maxAnalyzeBytes + 1 },
    });
    const b = await badge(await get('/badge/example-org/widget'));
    expect(b.message).toBe('view report');
    expect(b.isError).toBeUndefined();
    expect(analyze).not.toHaveBeenCalled();
  });

  it('engine failure -> isError badge, not stored', async () => {
    const { get, kv } = setup(() => {
      throw new Error('not implemented');
    });
    await get('/badge/example-org/widget');
    const b = await badge(await get('/badge/example-org/widget'));
    expect(b.isError).toBe(true);
    expect(kv.keys()).not.toContain(badgeCacheKey('example-org/widget'));
  });

  it('invalid repo path -> isError badge', async () => {
    const { get, gh } = setup();
    for (const p of ['/badge/only-owner', '/badge/a/b/c', '/badge/-bad/x']) {
      const b = await badge(await get(p));
      expect(b.isError).toBe(true);
    }
    expect(gh.calls).toHaveLength(0);
  });

  it('missing repo -> an isError "repo not found" badge after the background check', async () => {
    const { get } = setup();
    await get('/badge/nobody/nothing');
    const b = await badge(await get('/badge/nobody/nothing'));
    expect(b).toMatchObject({ isError: true, message: 'repo not found' });
  });

  it('no token and nothing cached -> isError badge', async () => {
    const { get } = setup(undefined, null);
    const b = await badge(await get('/badge/example-org/widget'));
    expect(b.isError).toBe(true);
  });

  it('shows the verdict in plain words', () => {
    expect(badgeFromReport(reportWith(1, 3, 'likely-ai'))).toMatchObject({ message: 'likely AI-built', color: 'blueviolet' });
    expect(badgeFromReport(reportWith(0, 10, 'partly-ai'))).toMatchObject({ message: 'partly AI-built', color: 'blue' });
    expect(badgeFromReport(reportWith(0, 10, 'likely-human'))).toMatchObject({ message: 'no clear AI signs', color: 'lightgrey' });
    expect(badgeFromReport(reportWith(0, 10, 'cant-tell'))).toMatchObject({ message: "can't tell", color: 'lightgrey' });
    expect(badgeFromReport(reportWith(0, 0)).message).toBe('view report');
  });
});
