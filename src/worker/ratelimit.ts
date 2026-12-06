/**
 * Provably's own per-visitor limits. The Workers Rate Limiting bindings (SCAN_LIMITER,
 * SCAN_MISS_LIMITER) are used when present, but Cloudflare Pages does not support them, so on
 * Pages (and in local Node dev and tests) an in-memory sliding window with the same numbers
 * stands in. It is per isolate, so only approximate, which is fine for an abuse brake.
 */

export class MemoryLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly periodMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Record one request for `key`; false when it is over the limit. */
  take(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.periodMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.hits.clear(); // keep memory bounded
    return true;
  }
}

/** Same numbers as wrangler.jsonc. */
export const FALLBACK_LIMITS = {
  all: { limit: 10, periodMs: 60_000 },
  miss: { limit: 3, periodMs: 60_000 },
} as const;

export interface Limiters {
  all: MemoryLimiter;
  miss: MemoryLimiter;
}

export function createLimiters(now?: () => number): Limiters {
  return {
    all: new MemoryLimiter(FALLBACK_LIMITS.all.limit, FALLBACK_LIMITS.all.periodMs, now),
    miss: new MemoryLimiter(FALLBACK_LIMITS.miss.limit, FALLBACK_LIMITS.miss.periodMs, now),
  };
}

/** Seconds a limited visitor is told to wait. */
export const RATE_LIMIT_RETRY_SECONDS = 60;

/** Use the binding when present, else the fallback. A failing binding never blocks a visitor. */
export async function allow(binding: RateLimit | undefined, fallback: MemoryLimiter, key: string): Promise<boolean> {
  if (binding) {
    try {
      const { success } = await binding.limit({ key });
      return success;
    } catch {
      return true;
    }
  }
  return fallback.take(key);
}

export function visitorKey(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? 'unknown';
}
