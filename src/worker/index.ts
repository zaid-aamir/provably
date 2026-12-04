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
import { analyze as engineAnalyze } from '../engine/index';
import type { Report, ScanData } from '../engine/types';
import { handleBadge } from './badge';
import type { Env } from './env';
import { SITE_SECURITY_HEADERS, withHeaders } from './headers';
import { createLimiters, type Limiters } from './ratelimit';
import { errorResponse } from './respond';
import { handleScan } from './scan-route';

export type { Env } from './env';
export { errorResponse } from './respond';

/** Injectable dependencies (tests, local dev). Production uses the defaults. */
export interface WorkerDeps {
  fetch?: typeof fetch;
  now?: () => number;
  /** In-memory rate limits used when the Rate Limiting bindings are absent. */
  limiters?: Limiters;
  /** The detection engine, for /badge (tests stub it). */
  analyze?: (scan: ScanData) => Report;
}

/** Per-isolate fallback limiters (only used when the bindings are missing). */
const defaultLimiters = createLimiters();

export async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  deps: WorkerDeps = {},
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const routeDeps = {
    fetch: deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)),
    now: deps.now ?? (() => Date.now()),
    limiters: deps.limiters ?? defaultLimiters,
  };
  const isRead = request.method === 'GET' || request.method === 'HEAD';

  if (pathname === '/api/scan') {
    if (!isRead) return errorResponse('method_not_allowed', 'Use GET.');
    return handleScan(request, env, ctx, routeDeps);
  }
  if (pathname.startsWith('/badge/')) {
    if (!isRead) return errorResponse('method_not_allowed', 'Use GET.');
    return handleBadge(request, env, ctx, { ...routeDeps, analyze: deps.analyze ?? engineAnalyze });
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
