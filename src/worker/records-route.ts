/**
 * POST /api/record (the report page's summary of a new scan) and POST /api/feedback ("Is this
 * right?"). Both are anonymous, rate-limited per visitor (in memory, nothing stored about the
 * visitor) and answer 204 whatever happened, so a failure never shows on the page.
 */
import type { Env } from './env';
import { MemoryLimiter, visitorKey } from './ratelimit';
import { parseFeedbackBody, parseRecordBody, RECORDS_LIMITS, storeFeedback, storeSummary } from './records';
import { errorResponse, JSON_HEADERS } from './respond';

const writeLimiter = new MemoryLimiter(RECORDS_LIMITS.writes.limit, RECORDS_LIMITS.writes.periodMs);

const done = () => new Response(null, { status: 204, headers: JSON_HEADERS });

async function bodyText(request: Request): Promise<string | null> {
  const len = Number(request.headers.get('content-length') ?? '0');
  if (len > RECORDS_LIMITS.maxSummaryBytes) return null;
  try {
    const text = await request.text();
    return text.length > RECORDS_LIMITS.maxSummaryBytes ? null : text;
  } catch {
    return null;
  }
}

export async function handleRecord(request: Request, env: Env, now: number, limiter: MemoryLimiter = writeLimiter): Promise<Response> {
  const text = await bodyText(request);
  const body = text === null ? null : parseRecordBody(text);
  if (!body) return errorResponse('invalid_input', 'Not a valid scan summary.');
  if (!limiter.take(visitorKey(request))) return done();
  await storeSummary(env, body, now);
  return done();
}

export async function handleFeedback(request: Request, env: Env, now: number, limiter: MemoryLimiter = writeLimiter): Promise<Response> {
  const text = await bodyText(request);
  const body = text === null ? null : parseFeedbackBody(text);
  if (!body) return errorResponse('invalid_input', 'Not a valid answer.');
  if (!limiter.take(visitorKey(request))) return done();
  await storeFeedback(env, body, now);
  return done();
}
