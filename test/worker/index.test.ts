import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../../src/worker/index';
import type { ApiError } from '../../src/engine/types';

const env = {} as Env;
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

async function call(path: string, init?: RequestInit) {
  // The Workers Request type and Node's differ slightly; the runtime objects are compatible.
  const req = new Request(`http://localhost${path}`, init) as unknown as Request<unknown, IncomingRequestCfProperties>;
  const res = await worker.fetch(req, env, ctx);
  return { res, body: await res.json<ApiError>() };
}

describe('worker router', () => {
  it('returns 501 JSON for /api/scan', async () => {
    const { res, body } = await call('/api/scan?repo=a/b');
    expect(res.status).toBe(501);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(body.error.code).toBe('not_implemented');
  });

  it('returns 501 JSON for /badge/*', async () => {
    const { res, body } = await call('/badge/a/b');
    expect(res.status).toBe(501);
    expect(body.error.code).toBe('not_implemented');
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
});
