import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../../src/worker/index';
import { SITE_SECURITY_HEADERS } from '../../src/worker/headers';
import { SCAN_CACHE, scanCacheKey } from '../../src/worker/env';
import { SCAN_SCHEMA_VERSION, type ApiError } from '../../src/engine/types';

const INDEX_HTML = '<!doctype html><title>Provably</title><div id="app"></div>';

/** Stand-in for the ASSETS binding: like Cloudflare's SPA fallback, every path gets index.html. */
function fakeAssets() {
  const seen: string[] = [];
  const assets = {
    fetch: async (input: Request | string) => {
      seen.push(typeof input === 'string' ? input : input.url);
      return new Response(INDEX_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  };
  return { assets, seen };
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

async function send(path: string, init?: RequestInit, env = {} as Env) {
  // The Workers Request type and Node's differ slightly; the runtime objects are compatible.
  const req = new Request(`http://localhost${path}`, init) as unknown as Request<unknown, IncomingRequestCfProperties>;
  return worker.fetch(req, env, ctx);
}

async function call(path: string, init?: RequestInit) {
  const res = await send(path, init);
  return { res, body: await res.json<ApiError>() };
}

describe('worker router', () => {
  it('returns 503 server_not_configured for /api/scan when there is no GitHub token', async () => {
    const { res, body } = await call('/api/scan?repo=a/b');
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(body.error.code).toBe('server_not_configured');
  });

  it('returns 400 invalid_input for a bad repo', async () => {
    const { res, body } = await call('/api/scan?repo=not-a-repo');
    expect(res.status).toBe(400);
    expect(body.error.code).toBe('invalid_input');
  });

  it('sets security headers itself on API responses (_headers does not apply to the Worker)', async () => {
    const { res } = await call('/api/scan?repo=a/b');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('answers /badge/* with shields.io endpoint JSON (an error badge when the server is not set up)', async () => {
    const res = await send('/badge/a/b');
    expect(res.status).toBe(200);
    const body = await res.json<{ schemaVersion: number; label: string; isError?: boolean }>();
    expect(body).toMatchObject({ schemaVersion: 1, label: 'provably', isError: true });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('rejects other methods on /api/scan', async () => {
    const { res, body } = await call('/api/scan', { method: 'POST' });
    expect(res.status).toBe(405);
    expect(body.error.code).toBe('method_not_allowed');
  });

  it('returns 404 JSON for unknown API routes', async () => {
    const { res, body } = await call('/api/nope');
    expect(res.status).toBe(404);
    expect(body.error.code).toBe('unknown_route');
  });

  it('serves index.html for a report URL fetched without Sec-Fetch-Mode (curl, crawlers, link previews)', async () => {
    const { assets, seen } = fakeAssets();
    const env = { ASSETS: assets } as unknown as Env;
    const res = await send('/facebook/react', { headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe(INDEX_HTML);
    expect(seen).toEqual(['http://localhost/facebook/react']);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe(SITE_SECURITY_HEADERS['Content-Security-Policy']);
  });
});

describe('worker headers and cache contract', () => {
  it('site security headers match src/web/public/_headers', () => {
    const text = readFileSync('src/web/public/_headers', 'utf8');
    for (const [k, v] of Object.entries(SITE_SECURITY_HEADERS)) {
      expect(text).toContain(`  ${k}: ${v}\n`);
    }
  });

  it('uses one cache key per repo (lowercase, versioned), with a TTL and a size limit', () => {
    expect(scanCacheKey('Facebook/React')).toBe(`scan:v${String(SCAN_SCHEMA_VERSION)}r2:facebook/react`);
    expect(SCAN_CACHE.ttlSeconds).toBeGreaterThan(0);
    expect(SCAN_CACHE.maxBytes).toBeLessThan(25 * 1024 * 1024); // KV value limit
  });
});
