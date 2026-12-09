/**
 * Provably's server code for /api/* and /badge/*. On Cloudflare Pages it runs as Pages Functions
 * (functions/ calls handleRequest through src/worker/pages.ts); dist/_routes.json limits them to
 * those paths, so static files and report pages (/owner/repo, the single-page-app fallback) are
 * served by Pages without running this code. `npm run dev:node` calls handleRequest directly.
 * Any other path that still reaches it is handed to the ASSETS binding (SPA fallback).
 *
 * CPU budget is 10 ms per request: fetch and splice GitHub bytes, never parse big JSON here.
 */
import { analyze as engineAnalyze, decodeTextModel, type TextModel, type TextModelFile } from '../engine/index';
import textModelFile from '../engine/text-model.json';
import type { Report, ScanData } from '../engine/types';
import { handleBadge } from './badge';
import { handleCode, handleScanPart } from './deep-route';
import type { Env } from './env';
import { SITE_SECURITY_HEADERS, withHeaders } from './headers';
import { createLimiters, type Limiters } from './ratelimit';
import { errorResponse } from './respond';
import { handleFeedback, handleRecord } from './records-route';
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

/** The text model, decoded on first use (badges only; reports are analysed in the browser). */
let textModel: TextModel | null | undefined;
function badgeAnalyze(scan: ScanData): Report {
  if (textModel === undefined) {
    const file = textModelFile as TextModelFile;
    textModel = file.version > 0 ? decodeTextModel(file) : null;
  }
  return engineAnalyze(scan, { textModel });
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
  if (pathname === '/api/scan/more') {
    if (!isRead) return errorResponse('method_not_allowed', 'Use GET.');
    return handleScanPart(request, env, ctx, routeDeps);
  }
  if (pathname === '/api/code') {
    if (!isRead) return errorResponse('method_not_allowed', 'Use GET.');
    return handleCode(request, env, ctx, routeDeps);
  }
  if (pathname === '/api/record' || pathname === '/api/feedback') {
    if (request.method !== 'POST') return errorResponse('method_not_allowed', 'Use POST.');
    return pathname === '/api/record' ? handleRecord(request, env, routeDeps.now()) : handleFeedback(request, env, routeDeps.now());
  }
  if (pathname.startsWith('/badge/')) {
    if (!isRead) return errorResponse('method_not_allowed', 'Use GET.');
    return handleBadge(request, env, ctx, { ...routeDeps, analyze: deps.analyze ?? badgeAnalyze });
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
