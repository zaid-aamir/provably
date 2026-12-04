/**
 * Byline Worker. Runs only for /api/* and /badge/* (wrangler.jsonc `run_worker_first`);
 * every other path is a static asset or the SPA fallback (index.html), served without
 * invoking this code.
 *
 * CPU budget is 10 ms per request: fetch and splice GitHub text, never parse big JSON here.
 */
import { API_ERROR_STATUS, type ApiError, type ApiErrorCode } from '../engine/types';
import type { Env } from './env';

export type { Env } from './env';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
} as const;

export function errorResponse(code: ApiErrorCode, message: string, retryAfterSeconds?: number): Response {
  const body: ApiError = { error: { code, message } };
  const headers: Record<string, string> = { ...JSON_HEADERS };
  if (retryAfterSeconds !== undefined) {
    body.error.retryAfterSeconds = retryAfterSeconds;
    headers['retry-after'] = String(retryAfterSeconds);
  }
  return new Response(JSON.stringify(body), { status: API_ERROR_STATUS[code], headers });
}

export async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  void env;
  void ctx;
  const { pathname } = new URL(request.url);

  if (pathname === '/api/scan') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return errorResponse('method_not_allowed', 'Use GET.');
    }
    return errorResponse('not_implemented', 'Scanning is not built yet.');
  }
  if (pathname.startsWith('/badge/')) {
    return errorResponse('not_implemented', 'Badges are not built yet.');
  }
  return errorResponse('unknown_route', 'There is nothing at this address.');
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return await handleRequest(request, env, ctx);
    } catch {
      // Never leak details (or secrets) in error bodies.
      return errorResponse('internal_error', 'Something went wrong on our side. Please try again.');
    }
  },
} satisfies ExportedHandler<Env>;
