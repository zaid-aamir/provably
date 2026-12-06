/** Shared Worker test harness: env with in-memory KV, fresh limiters, a ctx that collects waitUntil. */
import { readFileSync } from 'node:fs';
import type { Report, ScanData } from '../../src/engine/types';
import type { Verdict } from '../../src/engine/estimate';
import type { Env } from '../../src/worker/env';
import { handleRequest, type WorkerDeps } from '../../src/worker/index';
import { MemoryKV } from '../../src/worker/memory-kv';
import { createLimiters } from '../../src/worker/ratelimit';

export const NOW = Date.parse('2026-12-04T10:00:00Z');
export const TOKEN = 'ghp_test_token_not_real_0123456789';

export function loadScan(name: string): ScanData {
  return JSON.parse(readFileSync(`test/fixtures/${name}`, 'utf8')) as ScanData;
}

export function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pending.push(p);
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    /** Wait for every waitUntil promise, including ones added while waiting. */
    async flush() {
      while (pending.length) await pending.shift();
    },
  };
}

export interface Harness {
  env: Env;
  kv: MemoryKV;
  deps: WorkerDeps;
  flush: () => Promise<void>;
  get: (path: string, headers?: Record<string, string>) => Promise<Response>;
}

export function harness(opts: { fetch?: typeof fetch; token?: string | null; env?: Partial<Env>; analyze?: (s: ScanData) => Report } = {}): Harness {
  const now = NOW;
  const kv = new MemoryKV(() => now);
  const env = {
    REPORTS: kv.asKV(),
    ...(opts.token === null ? {} : { GITHUB_TOKEN: opts.token ?? TOKEN }),
    ...opts.env,
  } as unknown as Env;
  const made = makeCtx();
  const ctx = made.ctx;
  const flush = (): Promise<void> => made.flush();
  const deps: WorkerDeps = {
    now: () => now,
    limiters: createLimiters(() => now),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.analyze ? { analyze: opts.analyze } : {}),
  };
  return {
    env,
    kv,
    deps,
    flush,
    get: async (path, headers) => {
      const req = new Request(`http://localhost${path}`, { headers });
      const res = await handleRequest(req, env, ctx, deps);
      await flush();
      return res;
    },
  };
}

/** A minimal Report stub for badge tests (only the commits headline matters). */
export function reportWith(declared: number, sampleSize: number, verdict: Verdict = 'likely-ai'): Report {
  const percentFloor = sampleSize === 0 ? null : Math.floor((100 * declared) / sampleSize);
  return {
    estimate: { verdict },
    headline: {
      commits: {
        declared,
        sampleSize,
        total: sampleSize,
        percentFloor,
        truncated: false,
        span: { oldest: null, newest: null },
        byTier: { A: declared, B: 0 },
        viaSquashTrace: 0,
      },
    },
  } as unknown as Report;
}
