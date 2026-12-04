/**
 * Security headers. `src/web/public/_headers` only applies to assets Cloudflare serves without
 * running the Worker, so anything the Worker returns sets its own.
 */

/** Same as the `/*` block of src/web/public/_headers (a test keeps them in sync). */
export const SITE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

/** For JSON from /api/* and /badge/*: nothing in it should ever run or be framed. */
export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

/** Copy a response, adding any of `headers` it does not already have. */
export function withHeaders(res: Response, headers: Readonly<Record<string, string>>): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(headers)) {
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  return out;
}
