import { existsSync, readFileSync } from 'node:fs';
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
  pages_build_output_dir: string;
  compatibility_date: string;
  main?: string;
  assets?: unknown;
  account_id?: string;
  ratelimits?: unknown;
  kv_namespaces: Array<{ binding: string; id: string }>;
  d1_databases?: Array<{ binding: string; database_name: string; database_id: string; migrations_dir: string }>;
}

interface RoutesConfig {
  version: number;
  include: string[];
  exclude: string[];
}

describe('build and deploy config', () => {
  it('builds assets under the same dir the router reserves', () => {
    expect(viteConfig.build?.assetsDir).toBe(ASSETS_DIR);
  });

  it('is a Cloudflare Pages project called merovi that serves dist with the REPORTS cache', () => {
    const w = readJsonc('wrangler.jsonc') as WranglerConfig;
    expect(w.name).toBe('merovi');
    expect(w.pages_build_output_dir).toBe('./dist');
    expect(w.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Worker-only keys break `wrangler pages deploy`.
    expect(w.main).toBeUndefined();
    expect(w.assets).toBeUndefined();
    expect(w.ratelimits).toBeUndefined();
    expect(w.account_id).toBeUndefined();
    expect(w.kv_namespaces).toEqual([{ binding: 'REPORTS', id: '1d89ef62eaa84650b37994173de3e561' }]);
    expect(w.d1_databases).toEqual([
      { binding: 'RECORDS', database_name: 'merovi-records', database_id: '1e013ff7-6d19-4b56-8931-01538b37eb18', migrations_dir: 'migrations' },
    ]);
  });

  it('runs Pages Functions only for /api and /badge (everything else is static)', () => {
    const routes = JSON.parse(readFileSync('src/web/public/_routes.json', 'utf8')) as RoutesConfig;
    expect(routes.version).toBe(1);
    expect(routes.include).toEqual(['/api', '/api/*', '/badge', '/badge/*']);
    expect(routes.exclude).toEqual([]);
    expect(existsSync('functions/api/[[path]].ts')).toBe(true);
    expect(existsSync('functions/badge/[[path]].ts')).toBe(true);
    // No top-level 404.html: it would switch off Pages' single-page-app fallback for /owner/repo.
    expect(existsSync('src/web/public/404.html')).toBe(false);
  });

  it('deploys with wrangler pages to the main (production) branch', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string; scripts: Record<string, string> };
    expect(pkg.name).toBe('merovi');
    expect(pkg.scripts.deploy).toContain('wrangler pages deploy --branch main');
    expect(pkg.scripts.deploy).toMatch(/^npm run typecheck && npm test && npm run build && /);
  });
});
