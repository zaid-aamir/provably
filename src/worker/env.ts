/**
 * Pages Functions bindings and secrets (see wrangler.jsonc). Keep in sync with wrangler.jsonc.
 */
import { SCAN_SCHEMA_VERSION } from '../engine/types';

export interface Env {
  /**
   * Built site (dist/). Every path the Worker does not own (anything outside /api/* and
   * /badge/*) is answered with `ASSETS.fetch(request)`, which applies the SPA fallback.
   */
  ASSETS: Fetcher;
  /**
   * Scan cache. ONE key per repo (see scanCacheKey and SCAN_CACHE), with the scanned HEAD sha
   * in KV metadata. WHY not one key per HEAD sha: KV free storage is 1 GB and KV never evicts;
   * a key per push would fill it in about a day and then every put fails.
   * Lookup: `getWithMetadata(key, 'stream')`; if metadata.headSha !== live HEAD, cancel the
   * stream, rescan and overwrite. Free tier: 1,000 writes/day, so write only on a cache miss.
   */
  REPORTS: KVNamespace;
  /**
   * Anonymous scan summaries and "Is this right?" answers (Cloudflare D1, schema in migrations/;
   * see src/worker/records.ts). Optional: without it nothing is recorded and scans work as before.
   */
  RECORDS?: D1Database;
  /**
   * Read-only GitHub token (secret). Local dev: `.dev.vars`; production: `wrangler pages secret put
   * GITHUB_TOKEN --project-name provably` run by the owner. Missing => ApiError "server_not_configured".
   */
  GITHUB_TOKEN?: string;
  /**
   * Optional override of https://api.github.com/graphql, ONLY for local tests or a local
   * fake GitHub (set in .dev.vars for `npm run dev:node`). Never set in production.
   */
  GITHUB_GRAPHQL_URL?: string;
  /** Same, for the REST API (the code check's diffs). Never set in production. */
  GITHUB_REST_URL?: string;
  /**
   * Provably's own per-visitor limit on ALL scan requests (Workers Rate Limiting binding).
   * Pages does not support that binding, so in production it is absent and the in-memory
   * fallback in ratelimit.ts applies. Kept so the code works unchanged on Workers again.
   */
  SCAN_LIMITER?: RateLimit;
  /**
   * Stricter per-visitor limit checked only on a cache MISS (a fresh scan costs ~30-40 GitHub
   * points and 1 KV write). WHY: at 10 misses/minute one visitor could spend the token's
   * 5,000 points/hour in ~17 minutes. A global daily cap on misses may follow.
   */
  SCAN_MISS_LIMITER?: RateLimit;
}

/** KV metadata stored with each cached scan. */
export interface ScanCacheMetadata {
  headSha: string;
  /** Stored body size in bytes (lets /badge skip parsing big scans without reading them). */
  bytes?: number;
}

export const SCAN_CACHE = {
  /** Every put sets this TTL so storage stays bounded even for repos nobody views again. */
  ttlSeconds: 3 * 24 * 60 * 60,
  /**
   * Bodies bigger than this are served but not stored (X-Provably-Cache: bypass). Keeps the
   * worst case at ~200 entries per GB.
   */
  maxBytes: 5_000_000,
} as const;

/** "scan:v<SCAN_SCHEMA_VERSION>r2:<canonical owner/name, lowercase>" (r2: + .gitignore lines, template, removed config files). */
export function scanCacheKey(nameWithOwner: string): string {
  return `scan:v${String(SCAN_SCHEMA_VERSION)}r2:${nameWithOwner.toLowerCase()}`;
}

/**
 * Badge cache: "badge:v3:<owner/name lowercase>" (v3: the AI likelihood; v2 held the verdict, v1 the declared %) -> ShieldsEndpointBadge JSON, 24 h TTL.
 * A miss is computed from a cached scan (analyze() in the Worker) only when that scan is small
 * enough to parse well inside the 10 ms CPU limit; bigger scans get a "view report" badge.
 */
export const BADGE_CACHE = {
  ttlSeconds: 24 * 60 * 60,
  /** Largest cached scan the Worker will parse and analyse for a badge. */
  maxAnalyzeBytes: 1_500_000,
} as const;

/**
 * Deeper scans. One KV key per history part and per code check, keyed by the scanned HEAD sha
 * (a new push means new keys; the 3-day TTL clears old ones). Parts are shared by Deep and Max
 * (part 2 is the same data for both); the code check is cached per HEAD and sample list.
 */
export function partCacheKey(nameWithOwner: string, head: string, part: number, cursor: string | null): string {
  return `part:v${String(SCAN_SCHEMA_VERSION)}:${nameWithOwner.toLowerCase()}:${head}:${String(part)}:${cursor === null ? 'n' : shortHash(cursor)}`;
}

export function codeCacheKey(nameWithOwner: string, head: string, shas: readonly string[]): string {
  return `code:v1:${nameWithOwner.toLowerCase()}:${head}:${shortHash(shas.join(','))}`;
}

/** Largest code-check body stored. */
export const CODE_CACHE_MAX_BYTES = 2_000_000;

function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export function badgeCacheKey(ownerSlashName: string): string {
  return `badge:v3:${ownerSlashName.toLowerCase()}`;
}
