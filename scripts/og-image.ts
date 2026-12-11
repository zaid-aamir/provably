/**
 * `npx tsx scripts/og-image.ts`: draw the link-preview picture src/web/public/og.png (1200×630) that
 * Google, Slack, X and others show when someone shares https://merovi.pages.dev.
 *
 * "Mist & blush" (docs/design.md): the page colour, the logo (slate tile, monoline M, blush dash),
 * the wordmark, the line "How likely was this repo built with AI?" and the main-branch line with one
 * blush credit dot. Colours are the palette values from src/web/styles/tokens.css; fonts are the
 * site's own (node_modules/@fontsource-variable). Uses the same installed Edge/Chrome as
 * `npm run screenshots` (MEROVI_BROWSER to pick another). Run it again after changing the logo.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { launch } from './screenshots';

const OUT = resolve('src/web/public/og.png');
const WIDTH = 1200;
const HEIGHT = 630;

const require = createRequire(import.meta.url);
function fontDataUrl(pkg: string, file: string): string {
  const dir = join(dirname(require.resolve(`${pkg}/package.json`)), 'files');
  return `data:font/woff2;base64,${readFileSync(join(dir, file)).toString('base64')}`;
}

/** Palette values (tokens.css). */
const C = {
  page: '#F2F7F7',
  topbar: '#DCE8E8',
  surface: '#FFFFFF',
  text: '#2F3A3A',
  text2: '#4F5C5C',
  slate: '#3E4A4A',
  onSlate: '#F2F7F7',
  blush: '#F7CBCA',
  mist: '#D5E5E5',
  aqua: '#C2DADC',
};

function html(): string {
  const head = fontDataUrl('@fontsource-variable/space-grotesk', 'space-grotesk-latin-wght-normal.woff2');
  const body = fontDataUrl('@fontsource-variable/inter', 'inter-latin-wght-normal.woff2');
  // The branch: a solid slate line with hollow commit rings; one carries the blush credit dot.
  const nodes = [120, 260, 400, 540, 680, 820, 960, 1080];
  const rings = nodes
    .map((x, i) =>
      i === 5
        ? `<circle cx="${String(x)}" cy="40" r="17" fill="${C.surface}" stroke="${C.slate}" stroke-width="5"/><circle cx="${String(x)}" cy="40" r="8" fill="${C.blush}" stroke="${C.slate}" stroke-width="2"/>`
        : `<circle cx="${String(x)}" cy="40" r="11" fill="${C.surface}" stroke="${C.slate}" stroke-width="5"/>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Head'; src: url(${head}) format('woff2'); font-weight: 300 700; }
@font-face { font-family: 'Body'; src: url(${body}) format('woff2'); font-weight: 100 900; }
html, body { margin: 0; width: ${String(WIDTH)}px; height: ${String(HEIGHT)}px; overflow: hidden; background: ${C.page}; }
.card { position: relative; box-sizing: border-box; width: 100%; height: 100%; padding: 84px 96px 0; color: ${C.text}; font-family: 'Body', sans-serif; }
.band { position: absolute; inset: 0 0 auto 0; height: 14px; background: ${C.topbar}; }
.logo { display: flex; align-items: center; gap: 22px; }
.logo svg { width: 84px; height: 84px; }
.word { font: 600 72px/1 'Head', sans-serif; letter-spacing: -0.035em; }
h1 { margin: 64px 0 0; max-width: 900px; font: 600 68px/1.08 'Head', sans-serif; letter-spacing: -0.02em; }
p { margin: 26px 0 0; font: 400 28px/1.35 'Body', sans-serif; color: ${C.text2}; }
.branch { position: absolute; left: 0; right: 0; bottom: 44px; }
.site { position: absolute; right: 96px; top: 98px; font: 500 26px/1 'Body', sans-serif; color: ${C.text2}; }
</style></head><body><div class="card">
<div class="band"></div>
<div class="logo">
  <svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9.5" fill="${C.slate}"/><path d="M14 22.4V9.6l4.4 7.4 4.4-7.4v12.8" fill="none" stroke="${C.onSlate}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.7 17h2.4" fill="none" stroke="${C.blush}" stroke-width="2.5" stroke-linecap="round"/></svg>
  <span class="word">merovi</span>
</div>
<div class="site">merovi.pages.dev</div>
<h1>How likely was this repo built with AI?</h1>
<p>Paste a public GitHub repo. See the reasons and every piece of proof.</p>
<svg class="branch" width="${String(WIDTH)}" height="80" viewBox="0 0 ${String(WIDTH)} 80"><line x1="0" y1="40" x2="${String(WIDTH)}" y2="40" stroke="${C.slate}" stroke-width="5"/>${rings}</svg>
</div></body></html>`;
}

async function main(): Promise<void> {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    await page.setContent(html(), { waitUntil: 'load' });
    // A string, not a function: scripts are type-checked without the DOM library.
    await page.evaluate('document.fonts.ready.then(() => true)');
    await page.screenshot({ path: OUT, type: 'png' });
    console.log(`Wrote ${OUT}`);
  } finally {
    await browser.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
