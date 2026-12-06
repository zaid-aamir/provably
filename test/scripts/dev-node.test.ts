import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDevVars, parseHeadersFile, startDevServer, type DevServer } from '../../scripts/dev-node';
import type { ApiError, ScanData } from '../../src/engine/types';

let dist: string;
let demo: DevServer;
let plain: DevServer;

beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), 'provably-dev-node-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Provably</title><div id="app"></div>');
  writeFileSync(join(dist, '_headers'), '/*\n  X-Frame-Options: DENY\n/_app/*\n  Cache-Control: immutable\n');
  mkdirSync(join(dist, '_app'));
  writeFileSync(join(dist, '_app', 'main.js'), 'console.log(1)');
  const common = { distDir: dist, port: 0, quiet: true, devVarsPath: join(dist, 'missing.dev.vars'), fixturesDir: 'test/fixtures' };
  demo = await startDevServer({ ...common, demo: true });
  plain = await startDevServer(common);
}, 30_000);

afterAll(async () => {
  await demo.close();
  await plain.close();
  rmSync(dist, { recursive: true, force: true });
});

describe('local Node dev server', () => {
  it('serves the site with _headers, assets, and the SPA fallback for report URLs', async () => {
    const home = await fetch(`${demo.url}/`);
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toContain('text/html');
    expect(home.headers.get('x-frame-options')).toBe('DENY');
    expect(await home.text()).toContain('<div id="app">');

    const asset = await fetch(`${demo.url}/_app/main.js`);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(asset.headers.get('cache-control')).toBe('immutable');

    const report = await fetch(`${demo.url}/example-org/widget`);
    expect(await report.text()).toContain('<div id="app">');

    expect((await fetch(`${demo.url}/..%2f..%2fpackage.json`)).headers.get('content-type')).toContain('text/html');
  });

  it('demo mode answers /api/scan for demo repos from fixtures, with the visitor spelling', async () => {
    const res = await fetch(`${demo.url}/api/scan?repo=Example-Org/Widget`);
    expect(res.status).toBe(200);
    const scan = (await res.json()) as ScanData;
    expect(Object.keys(scan)[0]).toBe('requested');
    expect(scan.requested).toBe('Example-Org/Widget');
    expect(scan.repo.nameWithOwner).toBe('example-org/widget');
  });

  it('demo mode gives other repos a clear demo-mode error', async () => {
    const res = await fetch(`${demo.url}/api/scan?repo=facebook/react`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as ApiError;
    expect(body.error.message).toMatch(/Demo mode/);
  });

  it('without a token, the real Worker says the server is not configured', async () => {
    const res = await fetch(`${plain.url}/api/scan?repo=facebook/react`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as ApiError).error.code).toBe('server_not_configured');
    const unknown = await fetch(`${plain.url}/api/nope`);
    expect(unknown.status).toBe(404);
  });
});

describe('dev server parsers', () => {
  it('parses .dev.vars', () => {
    expect(parseDevVars('# c\nGITHUB_TOKEN="abc"\n\nexport X=1\nBAD\nY = \'two\'\r\n')).toEqual({ GITHUB_TOKEN: 'abc', X: '1', Y: 'two' });
  });

  it('parses _headers with splats', () => {
    const rules = parseHeadersFile('# x\n/*\n  A: 1\n/_app/*\n  B: 2\n');
    expect(rules).toHaveLength(2);
    expect(rules[1]?.pattern.test('/_app/x.js')).toBe(true);
    expect(rules[1]?.pattern.test('/other')).toBe(false);
    expect(rules[0]?.headers).toEqual([['A', '1']]);
  });
});
