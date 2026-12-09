/**
 * Deeper scans (the "Scan settings" control):
 *
 * GET /api/scan/more?repo=owner/name&head=<sha>&branch=<default branch>&part=<1-9>&prs=<cursor|none>
 *   -> one history part (ScanPart JSON). The browser asks for parts one after another after the
 *   normal scan (part 0), each a separate Pages Function request inside the 40-call budget.
 * GET /api/code?repo=owner/name&head=<sha>&shas=<sha,sha,...>
 *   -> sampled commit diffs as plain text (the code check), measured in the browser.
 *
 * Both are cached in KV per HEAD sha (partCacheKey, codeCacheKey) and written only on a miss.
 * A miss costs units of the per-visitor "deep" limit (DEEP_UNITS); a hit costs nothing extra.
 */
import { parseRepoInput } from '../engine/repo';
import { CODE_CAPS, MORE_CAPS, MORE_PARAMS, NO_PRS, type CacheStatus } from '../engine/types';
import { API_HEADERS } from '../engine/types';
import { fetchDiffs } from './diffs';
import { CODE_CACHE_MAX_BYTES, codeCacheKey, partCacheKey, SCAN_CACHE, type Env } from './env';
import { DEEP_UNITS, FALLBACK_LIMITS, MemoryLimiter, visitorKey } from './ratelimit';
import { apiErrorResponse, errorResponse, JSON_HEADERS } from './respond';
import { createSession, MESSAGES, scanPart } from './scan';
import { scanDeps, type RouteDeps } from './scan-route';

const SHA_RE = /^[0-9a-f]{40}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const CURSOR_RE = /^[A-Za-z0-9+/=_:-]{1,300}$/;

export const DEEP_LIMIT_MESSAGE =
  'Deeper scans read a lot from GitHub, so each visitor can run about 3 Deep scans (or 1 Max scan) every 10 minutes. This report uses what was read so far.';
export const DEEP_RETRY_SECONDS = FALLBACK_LIMITS.deep.periodMs / 1000;

const encoder = new TextEncoder();

function deepLimiter(deps: RouteDeps): MemoryLimiter {
  deps.limiters.deep ??= new MemoryLimiter(FALLBACK_LIMITS.deep.limit, FALLBACK_LIMITS.deep.periodMs, deps.now);
  return deps.limiters.deep;
}

function headers(status: CacheStatus, type = JSON_HEADERS['content-type'] ?? 'application/json; charset=utf-8'): Record<string, string> {
  return { ...JSON_HEADERS, 'content-type': type, [API_HEADERS.cache]: status };
}

async function cached(env: Env, key: string): Promise<{ value: ArrayBuffer | null; usable: boolean }> {
  try {
    return { value: await env.REPORTS.get(key, 'arrayBuffer'), usable: true };
  } catch {
    return { value: null, usable: false };
  }
}

function store(env: Env, ctx: ExecutionContext, key: string, bytes: Uint8Array): void {
  try {
    ctx.waitUntil(env.REPORTS.put(key, bytes, { expirationTtl: SCAN_CACHE.ttlSeconds }).catch(() => undefined));
  } catch {
    // KV failures never break a scan.
  }
}

export async function handleScanPart(request: Request, env: Env, ctx: ExecutionContext, deps: RouteDeps): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const ref = parseRepoInput(q.get(MORE_PARAMS.repo) ?? '');
  const head = q.get(MORE_PARAMS.head) ?? '';
  const branch = q.get(MORE_PARAMS.branch) ?? '';
  const part = Number(q.get(MORE_PARAMS.part));
  const prsRaw = q.get(MORE_PARAMS.prs) ?? NO_PRS;
  const prsCursor = prsRaw === NO_PRS ? null : prsRaw;
  if (
    !ref ||
    !SHA_RE.test(head) ||
    !BRANCH_RE.test(branch) ||
    !Number.isInteger(part) ||
    part < 1 ||
    part > MORE_CAPS.maxPart ||
    (prsCursor !== null && !CURSOR_RE.test(prsCursor))
  ) {
    return errorResponse('invalid_input', MESSAGES.invalid);
  }
  const sd = scanDeps(env, deps);
  if (!sd) return errorResponse('server_not_configured', MESSAGES.notConfigured);

  const nameWithOwner = `${ref.owner}/${ref.name}`;
  const key = partCacheKey(nameWithOwner, head, part, prsCursor);
  const hit = await cached(env, key);
  if (hit.value) return new Response(hit.value, { status: 200, headers: headers('hit') });

  if (!deepLimiter(deps).take(visitorKey(request), DEEP_UNITS.part)) {
    return errorResponse('rate_limited', DEEP_LIMIT_MESSAGE, DEEP_RETRY_SECONDS);
  }
  const result = await scanPart(createSession(sd), { owner: ref.owner, name: ref.name, defaultBranch: branch, head, part, prsCursor });
  if (!result.ok) return apiErrorResponse(result.status, result.error);
  const bytes = encoder.encode(result.body);
  const storeIt = hit.usable && result.cacheable && bytes.length <= SCAN_CACHE.maxBytes;
  if (storeIt) store(env, ctx, key, bytes);
  return new Response(bytes, { status: 200, headers: headers(storeIt ? 'miss' : 'bypass') });
}

export async function handleCode(request: Request, env: Env, ctx: ExecutionContext, deps: RouteDeps): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const ref = parseRepoInput(q.get(MORE_PARAMS.repo) ?? '');
  const head = q.get(MORE_PARAMS.head) ?? '';
  const shas = (q.get(MORE_PARAMS.shas) ?? '').split(',').filter((s) => s !== '');
  if (!ref || !SHA_RE.test(head) || shas.length === 0 || shas.length > CODE_CAPS.samples || !shas.every((s) => SHA_RE.test(s))) {
    return errorResponse('invalid_input', MESSAGES.invalid);
  }
  if (!env.GITHUB_TOKEN) return errorResponse('server_not_configured', MESSAGES.notConfigured);

  const textType = 'text/plain; charset=utf-8';
  const key = codeCacheKey(`${ref.owner}/${ref.name}`, head, shas);
  const hit = await cached(env, key);
  if (hit.value) return new Response(hit.value, { status: 200, headers: headers('hit', textType) });

  if (!deepLimiter(deps).take(visitorKey(request), DEEP_UNITS.code)) {
    return errorResponse('rate_limited', DEEP_LIMIT_MESSAGE, DEEP_RETRY_SECONDS);
  }
  const r = await fetchDiffs(
    { token: env.GITHUB_TOKEN, fetch: deps.fetch, ...(env.GITHUB_REST_URL ? { restUrl: env.GITHUB_REST_URL } : {}) },
    ref.owner,
    ref.name,
    shas,
  );
  if (r.samples === 0 && r.remaining !== null && r.remaining < 500) {
    return errorResponse('token_low', MESSAGES.tokenLow);
  }
  const storeIt = hit.usable && r.complete && r.bytes.length <= CODE_CACHE_MAX_BYTES;
  if (storeIt) store(env, ctx, key, r.bytes);
  return new Response(r.bytes, { status: 200, headers: headers(storeIt ? 'miss' : 'bypass', textType) });
}
