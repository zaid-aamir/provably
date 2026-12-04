import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import viteConfig from '../../vite.config';
import { ASSETS_DIR } from '../../src/engine/repo';

/** Strip // and /* *\/ comments from JSONC (good enough for our own wrangler.jsonc). */
function readJsonc(path: string): unknown {
  const text = readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(text);
}

interface WranglerConfig {
  name: string;
  main: string;
  account_id?: string;
  assets: { directory: string; not_found_handling: string; run_worker_first: string[] };
  kv_namespaces: Array<{ binding: string; id: string }>;
  ratelimits: Array<{ name: string; simple: { limit: number; period: number } }>;
}

describe('build and deploy config', () => {
  it('builds assets under the same dir the router reserves', () => {
    expect(viteConfig.build?.assetsDir).toBe(ASSETS_DIR);
  });

  it('wrangler serves dist with SPA fallback and runs the Worker first only for API and badge', () => {
    const w = readJsonc('wrangler.jsonc') as WranglerConfig;
    expect(w.name).toBe('byline');
    expect(w.main).toBe('src/worker/index.ts');
    expect(w.account_id).toBeUndefined();
    expect(w.assets.directory).toBe('./dist');
    expect(w.assets.not_found_handling).toBe('single-page-application');
    expect(w.assets.run_worker_first).toEqual(['/api/*', '/badge/*']);
    expect(w.kv_namespaces.map((k) => k.binding)).toEqual(['REPORTS']);
  });

  it('has a general scan limiter and a stricter one for cache misses', () => {
    const w = readJsonc('wrangler.jsonc') as WranglerConfig;
    const byName = new Map(w.ratelimits.map((r) => [r.name, r.simple]));
    const all = byName.get('SCAN_LIMITER');
    const miss = byName.get('SCAN_MISS_LIMITER');
    expect(all && miss).toBeTruthy();
    if (all && miss) expect(miss.limit).toBeLessThan(all.limit);
  });
});
