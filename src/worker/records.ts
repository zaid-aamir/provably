/**
 * Learning from real scans (round 2, step 3): a small anonymous summary of each NEW scan, and the
 * "Is this right?" answers, kept in Cloudflare D1 (binding RECORDS, schema in migrations/).
 *
 * WHY D1: the free plan allows 100,000 row writes a day (KV: 1,000, already used by the scan
 * cache) and 500 MB per database; one summary is about 2-4 KB, so roughly 100,000 scans fit.
 *
 * What is stored: the public repo's name, the scanned HEAD sha, the day, and (sent by the report
 * page) the estimate's inputs and result. NOTHING about the visitor: no IP address, no user agent,
 * no time of day. The in-memory rate limits read the IP only to count requests; it is never stored.
 *
 * Trust: a summary is accepted only for a (repo, HEAD) that this server itself scanned fresh
 * (noteNewScan on a cache miss), and only once (first write wins). Feedback needs the same row.
 *
 * Safety: every failure is swallowed and logged; recording never slows or breaks a scan. When the
 * database passes RECORDS_LIMITS.maxBytes, recording stops (logged) instead of failing.
 */
import type { Env } from './env';

export const RECORDS_LIMITS = {
  /** Stop writing well before the free plan's 500 MB per database. */
  maxBytes: 400_000_000,
  /** Largest summary accepted (bytes of JSON). */
  maxSummaryBytes: 16_000,
  /** Per-visitor writes (summaries + feedback) per 10 minutes. */
  writes: { limit: 20, periodMs: 600_000 },
} as const;

export const FEEDBACK_ANSWERS = ['right', 'more-ai', 'less-ai'] as const;
export type FeedbackAnswer = (typeof FEEDBACK_ANSWERS)[number];

/** Set once the database is near its size limit (per isolate; logged once). */
let full = false;

/** For tests. */
export function resetRecordsState(): void {
  full = false;
}

function day(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function checkSize(meta: unknown): void {
  const size = (meta as { size_after?: number } | undefined)?.size_after;
  if (typeof size === 'number' && size > RECORDS_LIMITS.maxBytes && !full) {
    full = true;
    console.warn(`records: database is ${String(Math.round(size / 1e6))} MB, recording stopped`);
  }
}

/** A cache miss: remember that this server scanned (repo, head) today. One row write. */
export function noteNewScan(env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>, nameWithOwner: string, headSha: string, now: number): void {
  const db = env.RECORDS;
  if (!db || full || !headSha) return;
  try {
    const p = db
      .prepare('INSERT OR IGNORE INTO scan_records (repo, head_sha, scanned_at) VALUES (?1, ?2, ?3)')
      .bind(nameWithOwner.toLowerCase(), headSha, day(now))
      .run()
      .then((r) => checkSize(r.meta))
      .catch((e: unknown) => console.warn(`records: note failed (${e instanceof Error ? e.message : 'error'})`));
    ctx.waitUntil(p);
  } catch {
    // never break a scan
  }
}

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[a-z0-9-]{1,39}\/[a-z0-9._-]{1,100}$/;

export interface RecordBody {
  repo: string;
  head: string;
  /** The compact summary (engine: src/engine/record.ts). */
  summary: Record<string, unknown>;
}

export interface FeedbackBody {
  repo: string;
  head: string;
  answer: FeedbackAnswer;
  /** "I maintain this repo" (unverified). */
  maintainer: boolean;
  /** The AI likelihood the page showed (1-99), or null. */
  likelihood: number | null;
}

export function parseRecordBody(raw: string): RecordBody | null {
  if (raw.length > RECORDS_LIMITS.maxSummaryBytes) return null;
  let b: unknown;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = b as Partial<RecordBody> | null;
  if (!o || typeof o.repo !== 'string' || typeof o.head !== 'string' || typeof o.summary !== 'object' || o.summary === null || Array.isArray(o.summary)) return null;
  const repo = o.repo.toLowerCase();
  if (!REPO.test(repo) || !SHA.test(o.head)) return null;
  return { repo, head: o.head, summary: o.summary };
}

export function parseFeedbackBody(raw: string): FeedbackBody | null {
  if (raw.length > 1_000) return null;
  let b: unknown;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = b as Partial<FeedbackBody> | null;
  if (!o || typeof o.repo !== 'string' || typeof o.head !== 'string' || !FEEDBACK_ANSWERS.includes(o.answer as FeedbackAnswer)) return null;
  const repo = o.repo.toLowerCase();
  if (!REPO.test(repo) || !SHA.test(o.head)) return null;
  const lk = typeof o.likelihood === 'number' && Number.isFinite(o.likelihood) ? Math.max(0, Math.min(100, Math.round(o.likelihood))) : null;
  return { repo, head: o.head, answer: o.answer as FeedbackAnswer, maintainer: o.maintainer === true, likelihood: lk };
}

export type WriteResult = 'stored' | 'ignored' | 'unavailable';

/** Fill in the summary of a row this server created (first write wins). */
export async function storeSummary(env: Env, body: RecordBody, now: number): Promise<WriteResult> {
  const db = env.RECORDS;
  if (!db || full) return 'unavailable';
  try {
    const depth = typeof body.summary.depth === 'string' ? body.summary.depth.slice(0, 12) : null;
    const r = await db
      .prepare('UPDATE scan_records SET summary = ?1, summary_at = ?2, depth = ?3 WHERE repo = ?4 AND head_sha = ?5 AND summary IS NULL')
      .bind(JSON.stringify(body.summary), day(now), depth, body.repo, body.head)
      .run();
    checkSize(r.meta);
    return (r.meta as { changes?: number }).changes ? 'stored' : 'ignored';
  } catch (e) {
    console.warn(`records: summary failed (${e instanceof Error ? e.message : 'error'})`);
    return 'unavailable';
  }
}

/** Store one answer, only for a (repo, head) this server scanned. */
export async function storeFeedback(env: Env, body: FeedbackBody, now: number): Promise<WriteResult> {
  const db = env.RECORDS;
  if (!db || full) return 'unavailable';
  try {
    const r = await db
      .prepare(
        'INSERT INTO feedback (repo, head_sha, answer, maintainer, likelihood, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM scan_records WHERE repo = ?1 AND head_sha = ?2)',
      )
      .bind(body.repo, body.head, body.answer, body.maintainer ? 1 : 0, body.likelihood, day(now))
      .run();
    checkSize(r.meta);
    return (r.meta as { changes?: number }).changes ? 'stored' : 'ignored';
  } catch (e) {
    console.warn(`records: feedback failed (${e instanceof Error ? e.message : 'error'})`);
    return 'unavailable';
  }
}
