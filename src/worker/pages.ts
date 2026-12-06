/**
 * Cloudflare Pages adapter. The two files in functions/ (functions/api/[[path]].ts and
 * functions/badge/[[path]].ts) are Pages Functions for /api/* and /badge/*; both hand the request
 * to the same handleRequest as before, so the API code does not know it runs on Pages.
 * dist/_routes.json (from src/web/public/_routes.json) makes Pages run them only for those paths;
 * everything else is a static file or the single-page-app fallback, served without any Function.
 */
import type { Env } from './env';
import { handleRequest } from './index';
import { errorResponse } from './respond';

/** The part of a Pages EventContext we use (kept small so tests can build one by hand). */
export interface PagesContext {
  request: Request;
  env: Env;
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export async function handlePages(context: PagesContext): Promise<Response> {
  // handleRequest only uses ctx.waitUntil (background KV writes and badge scans).
  const ctx = {
    waitUntil: (p: Promise<unknown>) => context.waitUntil(p),
    passThroughOnException: () => context.passThroughOnException(),
    props: {},
  } as unknown as ExecutionContext;
  try {
    return await handleRequest(context.request, context.env, ctx);
  } catch {
    // Never leak details (or secrets) in error bodies.
    return errorResponse('internal_error', 'Something went wrong on our side. Please try again.');
  }
}
