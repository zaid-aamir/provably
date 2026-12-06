import { describe, expect, it } from 'vitest';
import { onRequest as apiFunction } from '../../functions/api/[[path]]';
import { onRequest as badgeFunction } from '../../functions/badge/[[path]]';
import type { Env } from '../../src/worker/env';
import { handlePages } from '../../src/worker/pages';
import type { ApiError } from '../../src/engine/types';

/** A hand-built Pages EventContext with just what the Functions use. */
function context(path: string, init?: RequestInit, env = {} as Env) {
  const waited: Array<Promise<unknown>> = [];
  const request = new Request(`https://provably.pages.dev${path}`, init) as unknown as Request<
    unknown,
    IncomingRequestCfProperties<unknown>
  >;
  const ctx = {
    request,
    env,
    functionPath: path,
    waitUntil: (p: Promise<unknown>) => void waited.push(p),
    passThroughOnException: () => {},
    next: () => Promise.resolve(new Response('')),
    params: {},
    data: {},
  } as unknown as Parameters<typeof apiFunction>[0];
  return { ctx, waited };
}

describe('Pages Functions', () => {
  it('/api/scan runs the same handler as before (no token -> server_not_configured)', async () => {
    const res = await apiFunction(context('/api/scan?repo=a/b').ctx);
    expect(res.status).toBe(503);
    expect((await res.json<ApiError>()).error.code).toBe('server_not_configured');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('unknown /api paths and non-GET methods get JSON errors', async () => {
    const unknown = await apiFunction(context('/api/nope').ctx);
    expect((await unknown.json<ApiError>()).error.code).toBe('unknown_route');
    const post = await apiFunction(context('/api/scan?repo=a/b', { method: 'POST' }).ctx);
    expect((await post.json<ApiError>()).error.code).toBe('method_not_allowed');
  });

  it('/badge/* answers with shields.io endpoint JSON labelled provably', async () => {
    const res = await badgeFunction(context('/badge/a/b').ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ schemaVersion: 1, label: 'provably' });
  });

  it('never leaks error details when something throws', async () => {
    const { ctx } = context('/api/scan?repo=a/b');
    const broken = { ...ctx, request: null as unknown as Request };
    const res = await handlePages(broken);
    expect(res.status).toBe(500);
    expect((await res.json<ApiError>()).error.code).toBe('internal_error');
  });
});
