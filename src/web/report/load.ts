/**
 * Loading a report in the browser: GET /api/scan, then analyze(scan) locally.
 * The Worker only fetches; detection runs here (Worker CPU limit, see CLAUDE.md).
 */
import { formatRepo, scanApiPath, type RepoRef } from '../../engine/repo';
import { API_HEADERS, type CacheStatus, type Report, type ScanData } from '../../engine/types';
import { friendlyError, isApiError, type FriendlyError } from './errors';

/** Start of the error message scripts/dev-node.ts sends in demo mode for repos it has no fixture for. */
export const DEMO_MODE_PREFIX = 'Demo mode only has these example repos';

export type FetchLike =(input: string, init?: RequestInit) => Promise<Response>;
export type AnalyzeFn = (scan: ScanData) => Report;

export type ScanResult =
  | { ok: true; scan: ScanData; cache: CacheStatus | null }
  | { ok: false; error: FriendlyError };

function retryAfterFromHeader(res: Response): number | undefined {
  const raw = res.headers.get('Retry-After');
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function cacheStatus(res: Response): CacheStatus | null {
  const v = res.headers.get(API_HEADERS.cache);
  return v === 'hit' || v === 'miss' || v === 'bypass' ? v : null;
}

function looksLikeScan(body: unknown): body is ScanData {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as Partial<Record<keyof ScanData, unknown>>;
  return (
    typeof b.schemaVersion === 'number' &&
    typeof b.repo === 'object' &&
    b.repo !== null &&
    Array.isArray(b.commits) &&
    Array.isArray(b.prs)
  );
}

/** Fetch the scan for a repo. Never throws except for an AbortError when `signal` aborts. */
export async function fetchScan(repo: RepoRef, fetchImpl: FetchLike, signal?: AbortSignal): Promise<ScanResult> {
  const name = formatRepo(repo);
  let res: Response;
  try {
    res = await fetchImpl(scanApiPath(repo), { headers: { Accept: 'application/json' }, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    return { ok: false, error: friendlyError('network', name) };
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    if (signal?.aborted) throw e;
    body = undefined;
  }

  if (!res.ok) {
    if (isApiError(body)) {
      const error = friendlyError(body.error.code, name, {
        retryAfterSeconds: body.error.retryAfterSeconds ?? retryAfterFromHeader(res),
        status: res.status,
      });
      // The local demo server (npm run dev:demo) answers non-demo repos with its own notice;
      // show that instead of "repo not found", which would be wrong there.
      if (typeof body.error.message === 'string' && body.error.message.startsWith(DEMO_MODE_PREFIX)) {
        return { ok: false, error: { ...error, title: 'Not available in demo mode', message: body.error.message } };
      }
      return { ok: false, error };
    }
    return {
      ok: false,
      error: friendlyError('', name, { status: res.status, retryAfterSeconds: retryAfterFromHeader(res) }),
    };
  }

  if (!looksLikeScan(body)) return { ok: false, error: friendlyError('bad_response', name) };
  return { ok: true, scan: body, cache: cacheStatus(res) };
}

/** Run analyze() and turn a throw into a friendly error. */
export function runAnalyze(
  scan: ScanData,
  analyze: AnalyzeFn,
  repo: RepoRef,
): { ok: true; report: Report } | { ok: false; error: FriendlyError; detail: string } {
  try {
    return { ok: true, report: analyze(scan) };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return { ok: false, error: friendlyError('analysis_failed', formatRepo(repo)), detail };
  }
}
