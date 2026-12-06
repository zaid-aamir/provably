/**
 * `npm run screenshots`: open the built site in a headless browser, save a screenshot of every
 * page and state at desktop (1280px) and phone (390px) widths, and write a small check report
 * (console errors, requests to other sites, sideways scrolling, accessibility and contrast).
 *
 * No network: it starts the local demo server (scripts/dev-node.ts) on a free port and answers
 * /api/scan itself for the error, loading and "real data" scenes.
 * Browser: the Edge or Chrome already installed on this PC (playwright-core downloads nothing).
 * Set PROVABLY_BROWSER to a browser .exe path to use another one.
 *
 *   npm run screenshots                               every scene -> .screenshots/
 *   npm run screenshots -- --out docs/screenshots     choose the folder
 *   npm run screenshots -- --only home,report         scenes whose name starts with one of these
 *   npm run screenshots -- --widths 390               one width only
 *   npm run screenshots -- --reduced                  as a visitor who asked for reduced motion
 *   npm run screenshots -- --frames                   also film strips of the animated scenes
 *   npm run screenshots -- --tiles                    also cut each page into screen-sized pieces (easier to review)
 *   npm run screenshots -- --real <folder>            also render saved real scans (*.json) there
 *   npm run screenshots -- --strict                   exit 1 if any check fails
 *   npm run screenshots -- --no-build                 reuse dist/ as it is (default: vite build first)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page, type Route } from 'playwright-core';
import { startDevServer } from './dev-node';

/* ---------- scenes ---------- */

type ApiAnswer =
  /** Never answer: the page stays on its loading screen. */
  | { kind: 'hang' }
  /** Answer with this JSON. */
  | { kind: 'json'; status: number; body: unknown; headers?: Record<string, string>; delayMs?: number }
  /** Answer 200 with the contents of a saved scan file. */
  | { kind: 'file'; path: string };

export interface Scene {
  name: string;
  path: string;
  /** How /api/scan answers in this scene (default: the demo server's own answer). */
  api?: ApiAnswer;
  /** What must be true before the picture is taken (a JS expression run in the page). */
  ready?: string;
  /** Steps after the page is ready, e.g. open a tab (Playwright calls). */
  act?: (page: Page) => Promise<void>;
  /** Film strip: milliseconds after the page starts (or after `act`, if given) to capture. */
  frames?: number[];
  /** Skip the accessibility check (e.g. a scene frozen mid-animation). */
  skipAxe?: boolean;
}

/** The report page marks itself busy while it loads: wait until it is not. */
const REPORT_READY = `(() => { const el = document.querySelector('[aria-busy]'); return !!el && el.getAttribute('aria-busy') === 'false'; })()`;

const apiError = (status: number, code: string, extra: Record<string, unknown> = {}): ApiAnswer => ({
  kind: 'json',
  status,
  body: { error: { code, message: 'screenshot scene', ...extra } },
});

/** Click a tab by its visible name, if the page has it. */
const openTab = (name: RegExp) => async (page: Page) => {
  const tab = page.getByRole('tab', { name });
  if ((await tab.count()) > 0) await tab.first().click();
};

/**
 * Every page and state worth looking at. Keep names stable: they are the file names.
 * When the UI changes (new tabs, dialogs), add or adjust scenes here.
 */
export const SCENES: Scene[] = [
  { name: 'home', path: '/', frames: [0, 120, 300, 600, 1000, 1800] },
  {
    name: 'home-invalid-input',
    path: '/',
    act: async (page) => {
      await page.getByRole('textbox').first().fill('not a repo');
      await page.getByRole('textbox').first().press('Enter');
    },
  },
  { name: 'report', path: '/example-org/widget', ready: REPORT_READY, frames: [0, 150, 400, 800, 1400, 2400] },
  { name: 'report-tab-patterns', path: '/example-org/widget', ready: REPORT_READY, act: openTab(/patterns/i) },
  { name: 'report-tab-questions', path: '/example-org/widget', ready: REPORT_READY, act: openTab(/questions/i) },
  { name: 'report-tab-about-scan', path: '/example-org/widget', ready: REPORT_READY, act: openTab(/about this scan/i) },
  { name: 'report-merge-styles', path: '/example-org/styles', ready: REPORT_READY },
  {
    name: 'report-loading',
    path: '/example-org/widget',
    api: { kind: 'hang' },
    frames: [300, 2000, 4500, 7500, 11000],
    skipAxe: false,
  },
  { name: 'error-private-or-missing', path: '/someone/private-repo', api: apiError(404, 'not_found_or_private'), ready: REPORT_READY },
  { name: 'error-rate-limited', path: '/example-org/widget', api: apiError(429, 'rate_limited', { retryAfterSeconds: 40 }), ready: REPORT_READY },
  {
    name: 'error-github-rate-limited',
    path: '/example-org/widget',
    api: apiError(503, 'github_rate_limited', { retryAfterSeconds: 1500 }),
    ready: REPORT_READY,
  },
  { name: 'error-empty-repo', path: '/example-org/empty', api: apiError(404, 'empty_repo'), ready: REPORT_READY },
  { name: 'not-found', path: '/nope' },
  { name: 'about', path: '/about' },
  { name: 'privacy', path: '/privacy' },
];

/* ---------- checks run inside the page (strings: this project has no DOM types) ---------- */

/** Wait for fonts, then for every animation that ends by itself (looping ones are ignored). */
const SETTLE = `(async () => {
  try { await document.fonts.ready; } catch {}
  const deadline = Date.now() + 5000;
  for (;;) {
    const running = document.getAnimations().filter((a) => {
      const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
      return a.playState === 'running' && t && Number.isFinite(t.endTime);
    });
    if (running.length === 0 || Date.now() > deadline) break;
    await Promise.race([
      Promise.allSettled(running.map((a) => a.finished)),
      new Promise((r) => setTimeout(r, 400)),
    ]);
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
})()`;

/** Elements that stick out past the right edge (the cause of sideways scrolling). */
const OVERFLOW = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > vw + 1) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 1 || r.left < -1) {
        let scrollable = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { scrollable = true; break; }
        }
        if (scrollable || getComputedStyle(el).position === 'fixed') continue;
        const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '';
        out.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls + ' right=' + Math.round(r.right) + ' vw=' + vw);
        if (out.length >= 6) break;
      }
    }
    if (out.length === 0) out.push('page scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
  }
  return out;
})()`;

/** Buttons, tabs and inputs smaller than 24px (WCAG 2.2 target size). */
const SMALL_TARGETS = `(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, [role="tab"], input:not([type="hidden"]), select, a.button, summary')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.width < 24 || r.height < 24) {
      const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().slice(0, 40);
      out.push(el.tagName.toLowerCase() + ' "' + label + '" ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
  }
  return out.slice(0, 8);
})()`;

const AXE_RUN = `(async () => {
  const res = await axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    resultTypes: ['violations', 'incomplete'],
  });
  const brief = (list) => list.map((v) => ({
    id: v.id,
    help: v.help,
    nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(' '), why: (n.failureSummary || '').replace(/\\s+/g, ' ').slice(0, 300) })),
    count: v.nodes.length,
  }));
  return { violations: brief(res.violations), incomplete: brief(res.incomplete.filter((v) => v.id === 'color-contrast')) };
})()`;

interface AxeBrief {
  id: string;
  help: string;
  count: number;
  nodes: Array<{ target: string; why: string }>;
}

export interface SceneResult {
  scene: string;
  width: number;
  file: string;
  frames: string[];
  /** Screen-sized pieces of the page, top to bottom (with --tiles). */
  tiles: string[];
  /** Page height in CSS pixels. */
  pageHeight: number;
  consoleErrors: string[];
  failedRequests: string[];
  externalRequests: string[];
  overflow: string[];
  smallTargets: string[];
  axeViolations: AxeBrief[];
  /** Text axe could not measure (e.g. over a gradient): look at these by eye. */
  contrastUnchecked: AxeBrief[];
}

/* ---------- browser ---------- */

async function launch(): Promise<Browser> {
  const custom = process.env.PROVABLY_BROWSER;
  const attempts: Array<() => Promise<Browser>> = [];
  if (custom) attempts.push(() => chromium.launch({ executablePath: custom, headless: true }));
  attempts.push(() => chromium.launch({ channel: 'msedge', headless: true }));
  attempts.push(() => chromium.launch({ channel: 'chrome', headless: true }));
  attempts.push(() => chromium.launch({ headless: true }));
  let last: unknown;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (e) {
      last = e;
    }
  }
  throw new Error(
    `No browser could be started. Install Microsoft Edge or Google Chrome, or set PROVABLY_BROWSER to a browser .exe path. (${String(last).slice(0, 200)})`,
  );
}

interface Options {
  out: string;
  widths: number[];
  only: string[];
  reduced: boolean;
  frames: boolean;
  tiles: boolean;
  real: string | null;
  strict: boolean;
  build: boolean;
  fullPage: boolean;
}

function parseArgs(argv: string[]): Options {
  const value = (flag: string): string | null => {
    const i = argv.indexOf(flag);
    return i >= 0 ? (argv[i + 1] ?? null) : null;
  };
  return {
    out: resolve(value('--out') ?? '.screenshots'),
    widths: (value('--widths') ?? '1280,390').split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0),
    only: (value('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    reduced: argv.includes('--reduced'),
    frames: argv.includes('--frames'),
    tiles: argv.includes('--tiles'),
    real: value('--real'),
    strict: argv.includes('--strict'),
    build: !argv.includes('--no-build'),
    fullPage: !argv.includes('--viewport'),
  };
}

function viewportFor(width: number): { width: number; height: number } {
  return width <= 480 ? { width, height: 844 } : { width, height: 800 };
}

async function answerApi(route: Route, api: ApiAnswer): Promise<void> {
  if (api.kind === 'hang') return; // never fulfilled
  if (api.kind === 'file') {
    await route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      headers: { 'x-provably-cache': 'miss' },
      body: readFileSync(api.path, 'utf8'),
    });
    return;
  }
  if (api.delayMs) await new Promise((r) => setTimeout(r, api.delayMs));
  await route.fulfill({
    status: api.status,
    contentType: 'application/json; charset=utf-8',
    headers: api.headers ?? {},
    body: JSON.stringify(api.body),
  });
}

/** Scenes for saved real scans: /owner/name answered from the file. */
function realScenes(dir: string): Scene[] {
  const scenes: Scene[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.json')) continue;
    const path = join(dir, f);
    try {
      const scan = JSON.parse(readFileSync(path, 'utf8')) as { repo?: { nameWithOwner?: string } };
      const name = scan.repo?.nameWithOwner;
      if (!name) continue;
      const slug = basename(f, '.json').replace(/[^A-Za-z0-9_-]+/g, '-');
      const api: ApiAnswer = { kind: 'file', path };
      scenes.push({ name: `real-${slug}`, path: `/${name}`, api, ready: REPORT_READY });
      scenes.push({ name: `real-${slug}-tab-patterns`, path: `/${name}`, api, ready: REPORT_READY, act: openTab(/patterns/i) });
    } catch {
      // not a scan file
    }
  }
  return scenes;
}

async function shoot(browser: Browser, base: string, scene: Scene, width: number, opts: Options, axeSource: string): Promise<SceneResult> {
  const phone = width <= 480;
  const context = await browser.newContext({
    viewport: viewportFor(width),
    deviceScaleFactor: phone ? 2 : 1,
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: opts.reduced ? 'reduce' : 'no-preference',
    colorScheme: 'light',
    locale: 'en-GB',
    timezoneId: 'UTC',
  });
  const page = await context.newPage();
  const suffix = opts.reduced ? '-reduced' : '';
  const result: SceneResult = {
    scene: scene.name,
    width,
    file: join(opts.out, `${scene.name}-${String(width)}${suffix}.png`),
    frames: [],
    tiles: [],
    pageHeight: 0,
    consoleErrors: [],
    failedRequests: [],
    externalRequests: [],
    overflow: [],
    smallTargets: [],
    axeViolations: [],
    contrastUnchecked: [],
  };

  page.on('console', (m) => {
    // "Failed to load resource" is the browser echoing an HTTP status; the response listener below covers those.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) result.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => result.consoleErrors.push(`uncaught: ${e.message.slice(0, 300)}`));
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) result.externalRequests.push(url.slice(0, 200));
  });
  page.on('response', (r) => {
    const url = r.url();
    if (r.status() >= 400 && !url.includes('/api/scan')) result.failedRequests.push(`${String(r.status())} ${url.replace(base, '')}`);
  });

  if (scene.api) {
    const api = scene.api;
    await page.route('**/api/scan**', (route) => answerApi(route, api));
  }

  const wantFrames = opts.frames && scene.frames && scene.frames.length > 0;
  const frameShot = async (startedAt: number, times: number[]) => {
    for (const t of times) {
      const wait = t - (Date.now() - startedAt);
      if (wait > 0) await page.waitForTimeout(wait);
      const file = join(opts.out, 'frames', `${scene.name}-${String(width)}-${String(t).padStart(5, '0')}ms.png`);
      await page.screenshot({ path: file, fullPage: false, animations: 'allow' });
      result.frames.push(file);
    }
  };

  try {
    if (wantFrames && !scene.act && scene.api?.kind !== 'hang') {
      // Film the first moments of the page itself.
      await page.goto(base + scene.path, { waitUntil: 'commit' });
      await frameShot(Date.now(), scene.frames ?? []);
    } else {
      await page.goto(base + scene.path, { waitUntil: 'load' });
    }

    if (scene.api?.kind === 'hang') {
      if (wantFrames) await frameShot(Date.now(), scene.frames ?? []);
      else await page.waitForTimeout(1600);
    } else {
      if (scene.ready) await waitUntil(page, scene.ready, 20_000);
      await page.evaluate(SETTLE);
      if (scene.act) {
        await scene.act(page);
        if (wantFrames) await frameShot(Date.now(), scene.frames ?? []);
        await page.evaluate(SETTLE);
      }
    }

    // Browsers cannot paint a single image taller than ~16,000 device pixels (it wraps around),
    // so very long pages are cut off there; the tiles below still cover the whole page.
    const scale = phone ? 2 : 1;
    const vp = viewportFor(width);
    result.pageHeight = await page.evaluate<number>('Math.ceil(document.documentElement.scrollHeight)');
    const maxHeight = Math.floor(15_000 / scale);
    if (opts.fullPage && result.pageHeight > maxHeight) {
      await page.screenshot({ path: result.file, fullPage: true, animations: 'allow', clip: { x: 0, y: 0, width, height: maxHeight } });
    } else {
      await page.screenshot({ path: result.file, fullPage: opts.fullPage, animations: 'allow' });
    }
    if (opts.tiles) {
      const tileHeight = vp.height * 2;
      const count = Math.min(12, Math.max(1, Math.ceil(result.pageHeight / tileHeight)));
      for (let i = 0; i < count; i++) {
        const y = i * tileHeight;
        const height = Math.max(1, Math.min(tileHeight, result.pageHeight - y));
        const file = join(opts.out, 'tiles', `${scene.name}-${String(width)}${suffix}-p${String(i + 1)}of${String(count)}.png`);
        await page.screenshot({ path: file, fullPage: true, animations: 'allow', clip: { x: 0, y, width, height } });
        result.tiles.push(file);
      }
    }

    result.overflow = await page.evaluate<string[]>(OVERFLOW);
    result.smallTargets = await page.evaluate<string[]>(SMALL_TARGETS);
    if (!scene.skipAxe) {
      await page.evaluate(axeSource);
      const axe = await page.evaluate<{ violations: AxeBrief[]; incomplete: AxeBrief[] }>(AXE_RUN);
      result.axeViolations = axe.violations;
      result.contrastUnchecked = axe.incomplete;
    }
  } catch (e) {
    result.consoleErrors.push(`screenshot failed: ${String(e).slice(0, 300)}`);
  } finally {
    await context.close();
  }
  return result;
}

/**
 * Poll a JS expression until it is true. (page.waitForFunction would eval a string inside the
 * page, which the site's Content-Security-Policy rightly blocks; page.evaluate does not.)
 */
async function waitUntil(page: Page, expression: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await page.evaluate<boolean>(expression)) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${expression.slice(0, 80)}`);
    await page.waitForTimeout(50);
  }
}

function problems(r: SceneResult): string[] {
  const out: string[] = [];
  for (const e of r.consoleErrors) out.push(`console error: ${e}`);
  for (const e of r.failedRequests) out.push(`failed request: ${e}`);
  for (const e of r.externalRequests) out.push(`request to another site: ${e}`);
  for (const e of r.overflow) out.push(`sideways scroll: ${e}`);
  for (const v of r.axeViolations) {
    out.push(`accessibility (${v.id}, ${String(v.count)}x): ${v.help}${v.nodes[0] ? ` e.g. ${v.nodes[0].target}: ${v.nodes[0].why}` : ''}`);
  }
  return out;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.build) {
    const vite = join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin', 'vite.js');
    const built = spawnSync(process.execPath, [vite, 'build'], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (built.status !== 0) {
      console.error('vite build failed.');
      process.exit(1);
    }
  }
  if (!existsSync(resolve('dist', 'index.html'))) {
    console.error('dist/ is missing. Run `npm run build` first.');
    process.exit(1);
  }
  mkdirSync(opts.out, { recursive: true });
  if (opts.frames) mkdirSync(join(opts.out, 'frames'), { recursive: true });
  if (opts.tiles) mkdirSync(join(opts.out, 'tiles'), { recursive: true });

  let scenes = [...SCENES];
  if (opts.real) scenes = scenes.concat(realScenes(resolve(opts.real)));
  if (opts.only.length > 0) scenes = scenes.filter((s) => opts.only.some((o) => s.name.startsWith(o)));

  const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  const server = await startDevServer({
    distDir: resolve('dist'),
    port: 0,
    demo: true,
    quiet: true,
    devVarsPath: resolve('.dev.vars.none'),
    fixturesDir: resolve('test/fixtures'),
  });
  const browser = await launch();
  const results: SceneResult[] = [];
  try {
    for (const scene of scenes) {
      for (const width of opts.widths) {
        const r = await shoot(browser, server.url, scene, width, opts, axeSource);
        results.push(r);
        const bad = problems(r);
        console.log(`${bad.length === 0 ? 'ok  ' : 'FAIL'} ${scene.name} @${String(width)}${opts.reduced ? ' (reduced motion)' : ''}`);
        for (const b of bad) console.log(`       ${b}`);
        for (const t of r.smallTargets) console.log(`       note: small tap target: ${t}`);
        for (const c of r.contrastUnchecked) console.log(`       note: contrast not measurable for ${String(c.count)} element(s), e.g. ${c.nodes[0]?.target ?? ''}`);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  const reportFile = join(opts.out, `check-report${opts.reduced ? '-reduced' : ''}.json`);
  writeFileSync(reportFile, `${JSON.stringify(results, null, 2)}\n`);
  const failed = results.filter((r) => problems(r).length > 0);
  console.log('');
  console.log(`${String(results.length)} screenshots in ${opts.out}`);
  console.log(`${String(failed.length)} with problems. Details: ${reportFile}`);
  if (opts.strict && failed.length > 0) process.exit(1);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
