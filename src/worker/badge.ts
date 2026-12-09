/**
 * GET /badge/:owner/:repo -> shields.io endpoint JSON (see ShieldsEndpointBadge in types.ts).
 *
 *   badge KV hit ("badge:v2:<owner/repo>", 24 h)           -> serve it
 *   miss, cached scan <= BADGE_CACHE.maxAnalyzeBytes       -> analyze() it, store, serve the verdict
 *   miss, cached scan too big                              -> "view report" (stored)
 *   miss, no cached scan                                   -> start a scan in the background (cached
 *                                                             like /api/scan), serve a short-lived
 *                                                             "scanning" badge (not stored)
 *   anything fails                                         -> an isError badge (not stored)
 *
 * The verdict always comes from our own analysis of a scan we fetched; the Worker never accepts a
 * result from a client (query strings and bodies are ignored).
 */
import type { Verdict } from '../engine/estimate';
import type { Report, ScanData, ShieldsEndpointBadge } from '../engine/types';
import { formatRepo, isValidOwner, isValidRepoName, type RepoRef } from '../engine/repo';
import { BADGE_CACHE, badgeCacheKey, scanCacheKey, type Env, type ScanCacheMetadata } from './env';
import { allow, visitorKey } from './ratelimit';
import { badgeResponse } from './respond';
import { createSession, fetchMeta, requestedPrefix, scanWithMeta } from './scan';
import { storeScan, scanDeps, type RouteDeps } from './scan-route';

export interface BadgeDeps extends RouteDeps {
  analyze: (scan: ScanData) => Report;
}

const LABEL = 'provably';

export function viewReportBadge(cacheSeconds = 3600): ShieldsEndpointBadge {
  return { schemaVersion: 1, label: LABEL, message: 'view report', color: 'lightgrey', cacheSeconds };
}

export function scanningBadge(): ShieldsEndpointBadge {
  return { schemaVersion: 1, label: LABEL, message: 'scanning…', color: 'lightgrey', cacheSeconds: 300 };
}

export function errorBadge(message: string): ShieldsEndpointBadge {
  return { schemaVersion: 1, label: LABEL, message, color: 'red', isError: true, cacheSeconds: 300 };
}

/** Badge words and colour for each verdict. */
export const BADGE_VERDICT: Readonly<Record<Verdict, { message: string; color: string }>> = {
  'likely-ai': { message: 'likely AI-built', color: 'blueviolet' },
  'partly-ai': { message: 'partly AI-built', color: 'blue' },
  'likely-human': { message: 'no clear AI signs', color: 'lightgrey' },
  'cant-tell': { message: "can't tell", color: 'lightgrey' },
};

/** The report's verdict as a badge: "provably · likely AI-built". */
export function badgeFromReport(report: Report): ShieldsEndpointBadge {
  if (report.headline.commits.sampleSize === 0) return viewReportBadge();
  const { message, color } = BADGE_VERDICT[report.estimate.verdict];
  return { schemaVersion: 1, label: LABEL, message, color, cacheSeconds: 3600 };
}

function parseBadgePath(pathname: string): RepoRef | null {
  const segs = pathname.slice('/badge/'.length).split('/');
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs.length !== 2) return null;
  try {
    const owner = decodeURIComponent(segs[0] ?? '');
    const name = decodeURIComponent(segs[1] ?? '');
    return isValidOwner(owner) && isValidRepoName(name) ? { owner, name } : null;
  } catch {
    return null;
  }
}

function isBadge(v: unknown): v is ShieldsEndpointBadge {
  const b = v as ShieldsEndpointBadge | null;
  return !!b && b.schemaVersion === 1 && typeof b.label === 'string' && typeof b.message === 'string';
}

async function storeBadge(env: Env, key: string, badge: ShieldsEndpointBadge, ttlSeconds = BADGE_CACHE.ttlSeconds): Promise<void> {
  try {
    await env.REPORTS.put(key, JSON.stringify(badge), { expirationTtl: ttlSeconds });
  } catch {
    // KV failures never break a badge.
  }
}

/** Background job: scan the repo and cache the scan, so the next badge request can use it. */
async function scanAndStore(env: Env, ctx: ExecutionContext, deps: BadgeDeps, ref: RepoRef, badgeKey: string): Promise<void> {
  const sd = scanDeps(env, deps);
  if (!sd) return;
  const session = createSession(sd);
  const m = await fetchMeta(session, ref.owner, ref.name);
  if (!m.ok) {
    const code = m.error.error.code;
    if (code === 'not_found_or_private') await storeBadge(env, badgeKey, errorBadge('repo not found'), 3600);
    else if (code === 'empty_repo') await storeBadge(env, badgeKey, errorBadge('no commits'), 3600);
    return;
  }
  const { meta } = m;
  // Renamed or transferred: the scan is cached under the canonical name, which this badge
  // address will never look up. Point people at the report instead of rescanning every time.
  if (meta.repo.nameWithOwner.toLowerCase() !== formatRepo(ref).toLowerCase()) {
    await storeBadge(env, badgeKey, viewReportBadge());
  }
  try {
    const existing = await env.REPORTS.getWithMetadata<ScanCacheMetadata>(scanCacheKey(meta.repo.nameWithOwner), 'stream');
    if (existing.value) {
      await existing.value.cancel().catch(() => undefined);
      if (existing.metadata?.headSha === meta.headSha) return;
    }
  } catch {
    return;
  }
  const result = await scanWithMeta(session, meta);
  if (result.ok) storeScan(env, ctx, result, meta.requested);
}

export async function handleBadge(request: Request, env: Env, ctx: ExecutionContext, deps: BadgeDeps): Promise<Response> {
  const ref = parseBadgePath(new URL(request.url).pathname);
  if (!ref) return badgeResponse(errorBadge('invalid repo'));
  const repo = formatRepo(ref);
  const badgeKey = badgeCacheKey(repo);

  try {
    const cached: unknown = await env.REPORTS.get(badgeKey, 'json');
    if (isBadge(cached)) return badgeResponse(cached);
  } catch {
    // fall through
  }

  let entry: { value: ReadableStream | null; metadata: ScanCacheMetadata | null } | null;
  try {
    entry = await env.REPORTS.getWithMetadata<ScanCacheMetadata>(scanCacheKey(repo), 'stream');
  } catch {
    entry = null;
  }

  if (entry?.value) {
    const size = entry.metadata?.bytes;
    if (size === undefined || size > BADGE_CACHE.maxAnalyzeBytes) {
      await entry.value.cancel().catch(() => undefined);
      const badge = viewReportBadge();
      await storeBadge(env, badgeKey, badge);
      return badgeResponse(badge);
    }
    let badge: ShieldsEndpointBadge;
    try {
      const tail = await new Response(entry.value).text();
      const scan = JSON.parse(requestedPrefix(repo) + tail) as ScanData;
      badge = badgeFromReport(deps.analyze(scan));
    } catch {
      return badgeResponse(errorBadge('report unavailable'));
    }
    await storeBadge(env, badgeKey, badge);
    return badgeResponse(badge);
  }

  if (!env.GITHUB_TOKEN) return badgeResponse(errorBadge('not configured'));
  // A fresh scan costs GitHub points: same per-visitor brake as /api/scan cache misses.
  if (!(await allow(env.SCAN_MISS_LIMITER, deps.limiters.miss, visitorKey(request)))) {
    return badgeResponse(viewReportBadge(300));
  }
  ctx.waitUntil(scanAndStore(env, ctx, deps, ref, badgeKey).catch(() => undefined));
  return badgeResponse(scanningBadge());
}
