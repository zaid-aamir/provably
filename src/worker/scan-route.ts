/** GET /api/scan?repo=owner/name (or a github.com URL) -> ScanData JSON. */
import { SCAN_QUERY_PARAM, API_HEADERS } from '../engine/types';
import { parseRepoInput } from '../engine/repo';
import type { Env } from './env';
import { apiErrorResponse, errorResponse, JSON_HEADERS } from './respond';
import { createSession, fetchMeta, MESSAGES, scanWithMeta, type ScanDeps } from './scan';

export interface ScanRouteDeps {
  fetch: typeof fetch;
  now: () => number;
}

export function scanDeps(env: Env, deps: ScanRouteDeps): ScanDeps | null {
  if (!env.GITHUB_TOKEN) return null;
  const out: ScanDeps = { token: env.GITHUB_TOKEN, fetch: deps.fetch, now: deps.now };
  if (env.GITHUB_GRAPHQL_URL) out.graphqlUrl = env.GITHUB_GRAPHQL_URL;
  return out;
}

export async function handleScan(request: Request, env: Env, deps: ScanRouteDeps): Promise<Response> {
  const query = new URL(request.url).searchParams.get(SCAN_QUERY_PARAM) ?? '';
  const ref = parseRepoInput(query);
  if (!ref) return errorResponse('invalid_input', MESSAGES.invalid);

  const sd = scanDeps(env, deps);
  if (!sd) return errorResponse('server_not_configured', MESSAGES.notConfigured);

  const session = createSession(sd);
  const meta = await fetchMeta(session, ref.owner, ref.name);
  if (!meta.ok) return apiErrorResponse(meta.status, meta.error);

  const result = await scanWithMeta(session, meta.meta);
  if (!result.ok) return apiErrorResponse(result.status, result.error);
  return new Response(result.body, {
    status: 200,
    headers: { ...JSON_HEADERS, [API_HEADERS.cache]: 'bypass' },
  });
}
