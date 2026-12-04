/**
 * Byline Worker. wrangler.jsonc `run_worker_first` sends /api/* and /badge/* here first.
 * Cloudflare serves existing static files, and browser NAVIGATIONS to unknown paths
 * (Sec-Fetch-Mode: navigate) get the SPA index.html, without running this code. Every other
 * request that matches no file DOES reach the Worker: curl, search crawlers, link unfurlers
 * (Slack, Discord, X, Bluesky) asking for /owner/repo. Those are handed back to the assets
 * binding, which applies the SPA fallback, so a shared report link previews and indexes as a page.
 *
 * CPU budget is 10 ms per request: fetch and splice GitHub bytes, never parse big JSON here.
 */
import { API_ERROR_STATUS, type ApiError, type ApiErrorCode } from '../engine/types';
import type { Env } from './env';
import { API_SECURITY_HEADERS, SITE_SECURITY_HEADERS, withHeaders } from './headers';

export type { Env } from './env';

const JSON_HEADERS = {
  ...API_SECURITY_HEADERS,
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
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/badge') {
    return errorResponse('unknown_route', 'There is nothing at this address.');
  }
  // Not ours: a static file or a report page (/owner/repo). The binding applies the SPA fallback.
  return withHeaders(await env.ASSETS.fetch(request), SITE_SECURITY_HEADERS);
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
