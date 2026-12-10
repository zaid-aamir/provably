/**
 * Learning from real scans (round 2, step 3): after a NEW scan (the server's cache said "miss"),
 * post the anonymous summary (src/engine/record.ts) to /api/record. Once; failures are ignored.
 * Loaded on demand by the report page, so the summary builder stays out of the main bundle.
 */
import { buildRecord } from '../../engine/record';
import type { Report } from '../../engine/types';
import { postJson } from './feedback';
import type { FetchLike } from './load';

export const RECORD_PATH = '/api/record';

/** Post the anonymous summary of a new scan. Does nothing without a HEAD sha. */
export function sendRecord(report: Report, depth: string, fetchImpl: FetchLike): Promise<void> {
  const summary = buildRecord(report, depth);
  if (!summary) return Promise.resolve();
  return postJson(fetchImpl, RECORD_PATH, { repo: summary.repo, head: summary.head, summary });
}
