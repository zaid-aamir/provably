/**
 * GET /api/scan?repo=owner/name (or a github.com URL) -> ScanData JSON.
 *
 * Flow: validate input -> per-visitor limit -> repo meta (1 GitHub call: canonical name + live
 * HEAD) -> KV lookup (one key per repo, HEAD sha in metadata) -> hit: stream the cached bytes
 * with this visitor's `requested` prefix; miss: stricter miss limit -> full scan -> respond and
 * store (only on a miss, only complete scans, only bodies under SCAN_CACHE.maxBytes).
 * KV failures never break a scan: they turn into X-Provably-Cache: bypass.
 */
import { API_HEADERS, SCAN_QUERY_PARAM, type CacheStatus } from '../engine/types';
import { parseRepoInput } from '../engine/repo';
import { SCAN_CACHE, scanCacheKey, type Env, type ScanCacheMetadata } from './env';
import { noteNewScan } from './records';
import { allow, RATE_LIMIT_RETRY_SECONDS, visitorKey, type Limiters } from './ratelimit';
import { apiErrorResponse, errorResponse, JSON_HEADERS } from './respond';
import { createSession, fetchMeta, MESSAGES, requestedPrefix, scanWithMeta, type ScanDeps, type ScanResult } from './scan';

export interface RouteDeps {
  fetch: typeof fetch;
  now: () => number;
  limiters: Limiters;
}

export const RATE_LIMIT_MESSAGE = `You're scanning a lot of repos quickly. Please wait about ${String(RATE_LIMIT_RETRY_SECONDS)} seconds and try again.`;

const encoder = new TextEncoder();

export function scanDeps(env: Env, deps: Pick<RouteDeps, 'fetch' | 'now'>): ScanDeps | null {
  if (!env.GITHUB_TOKEN) return null;
  const out: ScanDeps = { token: env.GITHUB_TOKEN, fetch: deps.fetch, now: deps.now };
  if (env.GITHUB_GRAPHQL_URL) out.graphqlUrl = env.GITHUB_GRAPHQL_URL;
  return out;
}

/** Emit `prefix`, then everything from `rest` (a cache hit: no parsing, no copying). */
function prefixStream(prefix: Uint8Array, rest: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = rest.getReader();
  let sent = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(prefix);
        return;
      }
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function scanHeaders(status: CacheStatus): Record<string, string> {
  return { ...JSON_HEADERS, [API_HEADERS.cache]: status };
}

/**
 * Store a finished scan (without its `requested` prefix) if it is complete and small enough.
 * Returns the cache status to report and the full body bytes.
 */
export function storeScan(
  env: Env,
  ctx: ExecutionContext,
  result: Extract<ScanResult, { ok: true }>,
  requested: string,
  kvUsable = true,
): { status: CacheStatus; bytes: Uint8Array } {
  const bytes = encoder.encode(result.body);
  const prefixLen = encoder.encode(requestedPrefix(requested)).length;
  const tail = bytes.subarray(prefixLen);
  if (!kvUsable || !result.cacheable || tail.length > SCAN_CACHE.maxBytes || !env.REPORTS) {
    return { status: 'bypass', bytes };
  }
  const metadata: ScanCacheMetadata = { headSha: result.headSha, bytes: tail.length };
  try {
    const put = env.REPORTS.put(scanCacheKey(result.nameWithOwner), tail, {
      expirationTtl: SCAN_CACHE.ttlSeconds,
      metadata,
    });
    ctx.waitUntil(put.catch(() => undefined));
  } catch {
    return { status: 'bypass', bytes };
  }
  return { status: 'miss', bytes };
}

export async function handleScan(request: Request, env: Env, ctx: ExecutionContext, deps: RouteDeps): Promise<Response> {
  const query = new URL(request.url).searchParams.get(SCAN_QUERY_PARAM) ?? '';
  const ref = parseRepoInput(query);
  if (!ref) return errorResponse('invalid_input', MESSAGES.invalid);

  const sd = scanDeps(env, deps);
  if (!sd) return errorResponse('server_not_configured', MESSAGES.notConfigured);

  const ip = visitorKey(request);
  if (!(await allow(env.SCAN_LIMITER, deps.limiters.all, ip))) {
    return errorResponse('rate_limited', RATE_LIMIT_MESSAGE, RATE_LIMIT_RETRY_SECONDS);
  }

  const session = createSession(sd);
  const metaResult = await fetchMeta(session, ref.owner, ref.name);
  if (!metaResult.ok) return apiErrorResponse(metaResult.status, metaResult.error);
  const { meta } = metaResult;

  // Cache lookup: one key per repo; a different HEAD means rescan and overwrite.
  let kvUsable = true;
  try {
    const cached = await env.REPORTS.getWithMetadata<ScanCacheMetadata>(scanCacheKey(meta.repo.nameWithOwner), 'stream');
    if (cached.value) {
      if (cached.metadata?.headSha === meta.headSha) {
        const prefix = encoder.encode(requestedPrefix(meta.requested));
        return new Response(prefixStream(prefix, cached.value as ReadableStream<Uint8Array>), { status: 200, headers: scanHeaders('hit') });
      }
      await cached.value.cancel().catch(() => undefined);
    }
  } catch {
    kvUsable = false;
  }

  if (!(await allow(env.SCAN_MISS_LIMITER, deps.limiters.miss, ip))) {
    return errorResponse('rate_limited', RATE_LIMIT_MESSAGE, RATE_LIMIT_RETRY_SECONDS);
  }

  const result = await scanWithMeta(session, meta);
  if (!result.ok) return apiErrorResponse(result.status, result.error);
  const { status, bytes } = storeScan(env, ctx, result, meta.requested, kvUsable);
  // A new scan: remember it, so the report page may add its anonymous summary (records.ts).
  noteNewScan(env, ctx, result.nameWithOwner, result.headSha, deps.now());
  return new Response(bytes, { status: 200, headers: scanHeaders(status) });
}
