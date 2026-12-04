/** JSON response helpers shared by the Worker routes. */
import { API_ERROR_STATUS, type ApiError, type ApiErrorCode, type ShieldsEndpointBadge } from '../engine/types';
import { API_SECURITY_HEADERS } from './headers';

export const JSON_HEADERS: Readonly<Record<string, string>> = {
  ...API_SECURITY_HEADERS,
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export function errorResponse(code: ApiErrorCode, message: string, retryAfterSeconds?: number): Response {
  const body: ApiError = { error: { code, message } };
  const headers: Record<string, string> = { ...JSON_HEADERS };
  if (retryAfterSeconds !== undefined) {
    body.error.retryAfterSeconds = retryAfterSeconds;
    headers['retry-after'] = String(retryAfterSeconds);
  }
  return new Response(JSON.stringify(body), { status: API_ERROR_STATUS[code], headers });
}

/** An ApiError body we built ourselves (from scan.ts), with its status. */
export function apiErrorResponse(status: number, error: ApiError): Response {
  const headers: Record<string, string> = { ...JSON_HEADERS };
  if (error.error.retryAfterSeconds !== undefined) headers['retry-after'] = String(error.error.retryAfterSeconds);
  return new Response(JSON.stringify(error), { status, headers });
}

export function badgeResponse(badge: ShieldsEndpointBadge): Response {
  const maxAge = badge.cacheSeconds ?? 300;
  return new Response(JSON.stringify(badge), {
    status: 200,
    headers: { ...JSON_HEADERS, 'cache-control': `public, max-age=${String(maxAge)}` },
  });
}
