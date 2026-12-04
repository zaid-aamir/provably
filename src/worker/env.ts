/**
 * Worker bindings and secrets (see wrangler.jsonc). Keep in sync with wrangler.jsonc.
 */
export interface Env {
  /** Built site (dist/). Used to serve index.html for routes the Worker handles first, if needed. */
  ASSETS: Fetcher;
  /**
   * Report/scan cache. Key: "scan:v<SCAN_SCHEMA_VERSION>:<owner/repo lowercase>@<headSha>".
   * Free tier: 1,000 writes/day, so write only on a cache miss.
   */
  REPORTS: KVNamespace;
  /**
   * Read-only GitHub token (secret). Local dev: `.dev.vars`; production: `wrangler secret put
   * GITHUB_TOKEN` run by the owner. Missing => ApiError "server_not_configured".
   */
  GITHUB_TOKEN?: string;
  /**
   * Optional override of https://api.github.com/graphql, ONLY for local demo/tests
   * (e.g. `npm run dev:demo` pointing at a local fake GitHub). Never set in production.
   */
  GITHUB_GRAPHQL_URL?: string;
  /**
   * Byline's own per-visitor abuse limit (Workers Rate Limiting binding). Optional so tests
   * and older configs work without it; when absent, skip the check.
   */
  SCAN_LIMITER?: RateLimit;
}
