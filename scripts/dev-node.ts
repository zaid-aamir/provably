/**
 * Local dev server in plain Node, for machines where `wrangler pages dev` cannot run (e.g. Windows
 * Smart App Control blocks workerd.exe).
 *
 *   npm run dev:node   site + the REAL Worker code for /api/* and /badge/*, scanning GitHub with
 *                      the GITHUB_TOKEN from .dev.vars (values are never printed)
 *   npm run dev:demo   same, but /api/scan and /badge for the demo repos are answered from
 *                      test/fixtures (no token, no network); other repos get a demo-mode error
 *
 * What it does: serves dist/ (run `vite build`, or `vite build --watch` alongside) with the SPA
 * fallback and the headers from dist/_headers, and hands /api/* and /badge/* to the Worker's
 * handleRequest with an in-memory KV (src/worker/memory-kv.ts) and in-memory rate limits.
 * It is close to production, not identical: Cloudflare's CPU limits are not enforced here.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatRepo, parseRepoInput } from '../src/engine/repo';
import { SCAN_QUERY_PARAM, type ApiError, type ScanData } from '../src/engine/types';

/* ---------- The Worker is loaded at runtime: its types need @cloudflare/workers-types, which
 * this Node-typed project does not load, so it is imported through a variable path. ---------- */

interface WorkerModule {
  handleRequest(request: Request, env: unknown, ctx: unknown, deps?: unknown): Promise<Response>;
}
interface MemoryKVModule {
  MemoryKV: new () => { asKV(): unknown };
}
interface BadgeModule {
  badgeFromReport(report: unknown): unknown;
  errorBadge(message: string): unknown;
}
interface EngineModule {
  analyze(scan: ScanData): unknown;
}

async function load<T>(relative: string): Promise<T> {
  const path: string = relative; // a variable, so TypeScript does not follow the import
  return (await import(path)) as T;
}

/* ---------- .dev.vars ---------- */

/** Parse a .dev.vars / .env style file: KEY=VALUE lines, # comments, optional quotes. */
export function parseDevVars(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/* ---------- _headers ---------- */

interface HeaderRule {
  pattern: RegExp;
  headers: Array<[string, string]>;
}

/** Parse Cloudflare's _headers format (path lines, then indented "Name: value" lines). */
export function parseHeadersFile(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      const src = raw
        .trim()
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/:[A-Za-z]\w*/g, '[^/]+');
      current = { pattern: new RegExp(`^${src}$`), headers: [] };
      rules.push(current);
    } else if (current) {
      const i = raw.indexOf(':');
      if (i > 0) current.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]);
    }
  }
  return rules;
}

/* ---------- static files ---------- */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The file for a URL path, like Cloudflare's auto-trailing-slash handling; null = no match. */
function staticFile(distDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const base = resolve(distDir);
  const target = normalize(join(base, decoded));
  if (target !== base && !target.startsWith(base + sep)) return null; // path traversal
  const candidates = decoded.endsWith('/')
    ? [join(target, 'index.html')]
    : [target, `${target}.html`, join(target, 'index.html')];
  return candidates.find(isFile) ?? null;
}

/* ---------- demo fixtures ---------- */

interface Demo {
  byName: Map<string, ScanData>;
  names: string[];
}

export function loadDemoFixtures(fixturesDir: string): Demo {
  const files = [join(fixturesDir, 'sample-scan.json'), join(fixturesDir, 'merge-styles-scan.json')];
  const scansDir = join(fixturesDir, 'scans');
  if (existsSync(scansDir)) {
    for (const f of readdirSync(scansDir)) if (f.endsWith('.json')) files.push(join(scansDir, f));
  }
  const byName = new Map<string, ScanData>();
  const names: string[] = [];
  for (const f of files) {
    if (!isFile(f)) continue;
    try {
      const scan = JSON.parse(readFileSync(f, 'utf8')) as ScanData;
      if (!scan.repo?.nameWithOwner) continue;
      names.push(scan.repo.nameWithOwner);
      byName.set(scan.repo.nameWithOwner.toLowerCase(), scan);
      if (typeof scan.requested === 'string') byName.set(scan.requested.toLowerCase(), scan);
    } catch {
      // skip unreadable fixtures
    }
  }
  return { byName, names };
}

const API_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

function jsonResponse(status: number, value: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { ...API_HEADERS, ...extra } });
}

function demoError(names: string[]): ApiError {
  return {
    error: {
      code: 'not_found_or_private',
      message: `Demo mode only has these example repos: ${names.join(', ')}. To scan real repos, put a GitHub token in .dev.vars and run npm run dev:node (see docs/OWNER-SETUP.md).`,
    },
  };
}

/* ---------- server ---------- */

export interface DevServerOptions {
  distDir: string;
  port: number;
  host?: string;
  demo?: boolean;
  /** Path to .dev.vars (missing file = no vars). */
  devVarsPath?: string;
  fixturesDir?: string;
  quiet?: boolean;
}

export interface DevServer {
  url: string;
  server: Server;
  close(): Promise<void>;
}

async function toWebRequest(req: IncomingMessage, origin: string): Promise<Request> {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  headers.set('cf-connecting-ip', req.socket.remoteAddress ?? '127.0.0.1');
  const method = req.method ?? 'GET';
  let body: Uint8Array | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    body = new Uint8Array(Buffer.concat(chunks));
  }
  return new Request(new URL(req.url ?? '/', origin), { method, headers, body });
}

async function send(res: ServerResponse, response: Response, method: string, extraHeaders: Array<[string, string]> = []): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => {
    headers[k] = v;
  });
  for (const [k, v] of extraHeaders) if (!(k.toLowerCase() in headers)) headers[k.toLowerCase()] = v;
  res.writeHead(response.status, headers);
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(Buffer.from(await response.arrayBuffer()));
}

export async function startDevServer(opts: DevServerOptions): Promise<DevServer> {
  const log = opts.quiet ? () => {} : (m: string) => console.log(m);
  const worker = await load<WorkerModule>('../src/worker/index.ts');
  const { MemoryKV } = await load<MemoryKVModule>('../src/worker/memory-kv.ts');
  const badges = await load<BadgeModule>('../src/worker/badge.ts');
  const engine = await load<EngineModule>('../src/engine/index.ts');

  const vars = opts.devVarsPath && isFile(opts.devVarsPath) ? parseDevVars(readFileSync(opts.devVarsPath, 'utf8')) : {};
  const env: Record<string, unknown> = { REPORTS: new MemoryKV().asKV() };
  if (vars.GITHUB_TOKEN) env.GITHUB_TOKEN = vars.GITHUB_TOKEN;
  if (vars.GITHUB_GRAPHQL_URL) env.GITHUB_GRAPHQL_URL = vars.GITHUB_GRAPHQL_URL;
  const pending = new Set<Promise<unknown>>();
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      const q = p.catch(() => undefined).finally(() => pending.delete(q));
      pending.add(q);
    },
    passThroughOnException() {},
  };
  const demo = opts.demo ? loadDemoFixtures(opts.fixturesDir ?? 'test/fixtures') : null;

  async function demoAnswer(request: Request): Promise<Response | null> {
    if (!demo) return null;
    const url = new URL(request.url);
    if (url.pathname === '/api/scan') {
      const ref = parseRepoInput(url.searchParams.get(SCAN_QUERY_PARAM) ?? '');
      if (!ref) return null; // let the Worker answer invalid_input
      const scan = demo.byName.get(formatRepo(ref).toLowerCase());
      if (!scan) return jsonResponse(404, demoError(demo.names));
      const { requested: _old, ...rest } = scan;
      return jsonResponse(200, { requested: formatRepo(ref), ...rest }, { 'x-provably-cache': 'hit' });
    }
    if (url.pathname.startsWith('/badge/')) {
      const [owner = '', name = ''] = url.pathname.slice('/badge/'.length).split('/');
      const ref = parseRepoInput(`${decodeURIComponent(owner)}/${decodeURIComponent(name)}`);
      const scan = ref ? demo.byName.get(formatRepo(ref).toLowerCase()) : undefined;
      if (!scan) return jsonResponse(200, badges.errorBadge('demo: unknown repo'));
      try {
        return jsonResponse(200, badges.badgeFromReport(engine.analyze(scan)));
      } catch {
        return jsonResponse(200, badges.errorBadge('report unavailable'));
      }
    }
    return null;
  }

  const server = createServer((req, res) => {
    void (async () => {
      const method = req.method ?? 'GET';
      try {
        const request = await toWebRequest(req, `http://${req.headers.host ?? 'localhost'}`);
        const { pathname } = new URL(request.url);
        if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/badge' || pathname.startsWith('/badge/')) {
          const response = (await demoAnswer(request)) ?? (await worker.handleRequest(request, env, ctx));
          await send(res, response, method);
          return;
        }
        // Static site with the SPA fallback and _headers.
        const headersFile = join(opts.distDir, '_headers');
        const rules = isFile(headersFile) ? parseHeadersFile(readFileSync(headersFile, 'utf8')) : [];
        const extra = rules.filter((r) => r.pattern.test(pathname)).flatMap((r) => r.headers);
        const file = staticFile(opts.distDir, pathname) ?? (isFile(join(opts.distDir, 'index.html')) ? join(opts.distDir, 'index.html') : null);
        if (!file) {
          await send(res, new Response('The site is still building. Refresh in a few seconds.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }), method);
          return;
        }
        const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
        await send(res, new Response(readFileSync(file), { status: 200, headers: { 'content-type': type } }), method, extra);
      } catch {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Local dev server error.');
      }
    })();
  });

  await new Promise<void>((ok, bad) => {
    server.once('error', bad);
    server.listen(opts.port, opts.host ?? '127.0.0.1', () => ok());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  const url = `http://${opts.host ?? '127.0.0.1'}:${String(port)}`;

  log('');
  log(`  Provably is running at ${url}`);
  if (demo) {
    log(`  Demo mode: example repos only (${demo.names.join(', ')}). No GitHub token used.`);
    log(`  Try ${url}/${demo.names[0] ?? 'example-org/widget'}`);
  } else if (env.GITHUB_TOKEN) {
    log('  GITHUB_TOKEN loaded from .dev.vars (value not shown). Scans call GitHub for real.');
  } else {
    log('  No GITHUB_TOKEN in .dev.vars: scans will say "server not set up".');
    log('  Use `npm run dev:demo` to try the site without a token, or see docs/OWNER-SETUP.md.');
  }
  log('  Press Ctrl+C to stop.');
  log('');

  return {
    url,
    server,
    close: async () => {
      await Promise.allSettled([...pending]);
      await new Promise<void>((ok) => server.close(() => ok()));
    },
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const portArg = args.indexOf('--port');
  const port = portArg >= 0 ? Number(args[portArg + 1]) : 8787;
  startDevServer({
    distDir: resolve('dist'),
    port: Number.isFinite(port) ? port : 8787,
    demo: args.includes('--demo'),
    devVarsPath: resolve('.dev.vars'),
    fixturesDir: resolve('test/fixtures'),
  }).catch((e: unknown) => {
    const code = (e as { code?: string }).code;
    console.error(code === 'EADDRINUSE' ? `Port ${String(port)} is busy. Close the other server or use --port 8788.` : 'Could not start the dev server.');
    process.exit(1);
  });
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) main();
