/**
 * `npx tsx scripts/estimate/code-eval.ts`: round 2, step 5.2. Do code-structure signals (tree-sitter,
 * scripts/estimate/code-structure.ts) help the repo model? Keep them only if held-out results improve.
 *
 *  1. For each repo in the code corpus (.cache/estimate/code-corpus/, from code-corpus.ts), measure
 *     recent vs older code and cache it in .cache/estimate/code-structure/ (resumable).
 *  2. Out of fold on TRAINING repos with code measured: the site's repo-model config with and
 *     without the code signals ("change": recent minus the repo's own older code; "level": recent).
 *  3. TEST=1: score the test repos with code measured once, both ways.
 *
 * Also (round 2 additions B and G), measured here from the same corpus:
 *  - per-author shift (B): for authors with >= AUTHOR_MIN sampled diffs, their recent code vs their
 *    OWN earlier code (docstring uniformity, error handling, formatting, comment density); the repo
 *    value is the sample-weighted mean over those authors.
 *  - duplication (G): near-identical 4-line blocks added in two or more files of the same commit.
 *  - over-defensive guards (G): broad catch / except, null checks and fallback defaults per 100 lines.
 *  Both as recent minus the repo's own older code. Churn (added code rewritten within ~14 days) and
 *  test symmetry are NOT measurable here: the corpus keeps only added lines of non-test files.
 *
 * Uses ITEMSCORES_DIR (default the PU dump the site's model was made from).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORPUS_DIR, type CorpusSample } from './code-corpus';
import { measureSamples, repoStructure, STRUCT_IDS, type StructValues } from './code-structure';
import { PREPARED_DIR } from './prepare';
import { auc, fitConfig, loadRepoRows, logitOf, oof, opResult, thresholdFor, type Config, type RepoRow } from './repo-level';

const OUT_DIR = '.cache/estimate/code-structure';
const DIR = process.env.ITEMSCORES_DIR ?? '.cache/estimate/itemscores-pu';
/** Under this many measured samples a repo's code signals are left out (too noisy to split in two). */
const MIN_SAMPLES = 10;

interface Measured {
  name: string;
  samples: number;
  recent: StructValues;
  older: StructValues;
  change: StructValues;
}

async function measureAll(): Promise<Map<string, Measured>> {
  mkdirSync(OUT_DIR, { recursive: true });
  const out = new Map<string, Measured>();
  const files = readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.json')).sort();
  let done = 0;
  for (const f of files) {
    const cached = join(OUT_DIR, f);
    let m: Measured | null;
    if (existsSync(cached)) m = JSON.parse(readFileSync(cached, 'utf8')) as Measured;
    else {
      const c = JSON.parse(readFileSync(join(CORPUS_DIR, f), 'utf8')) as { name: string; samples: CorpusSample[] };
      const s = await repoStructure(c.samples);
      m = { name: c.name, ...s };
      writeFileSync(cached, JSON.stringify(m));
      done++;
      if (done % 20 === 0) console.log(`measured ${String(done)} repos`);
    }
    out.set(m.name.toLowerCase(), m);
  }
  return out;
}

/* ---------------------------------------------------------------- B and G */

const AUTHOR_MIN = 8;
const BROAD = /\bexcept\s*(Exception\s*)?(as\s+\w+\s*)?:|\bcatch\s*(\(\s*\w*\s*\))?\s*\{/g;
const NULLCHK = /[!=]==?\s*(null|undefined)\b|\bis\s+(not\s+)?None\b|\?\?|\?\./g;
const FALLBACK = /\|\|\s*(''|""|\[\]|\{\}|0|null)|\bor\s+(''|""|\[\]|\{\}|0|None)\b|\.get\([^,()]+,/g;

interface Extra {
  dup: number | null;
  guards: number | null;
  fmt: number | null;
}

/** Duplication, guards and formatting spread of a set of samples (null when too little code). */
function extraOf(samples: readonly CorpusSample[]): Extra {
  let blocks = 0;
  let dupBlocks = 0;
  let lines = 0;
  let guards = 0;
  const lens: number[] = [];
  for (const smp of samples) {
    const where = new Map<string, Set<string>>();
    for (const f of smp.files) {
      const ls = f.added.split('\n').map((l) => l.trim()).filter((l) => l !== '');
      lines += ls.length;
      for (const l of ls) {
        guards += (l.match(BROAD) ?? []).length + (l.match(NULLCHK) ?? []).length + (l.match(FALLBACK) ?? []).length;
        lens.push(Math.min(l.length, 200));
      }
      for (let i = 0; i + 4 <= ls.length; i += 4) {
        const key = ls.slice(i, i + 4).join('\n');
        if (key.length < 40) continue;
        blocks++;
        const set = where.get(key) ?? new Set<string>();
        set.add(f.path);
        where.set(key, set);
      }
    }
    for (const files of where.values()) if (files.size >= 2) dupBlocks += files.size;
  }
  if (lines < 50) return { dup: null, guards: null, fmt: null };
  const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
  const sd = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length);
  return { dup: blocks > 0 ? dupBlocks / blocks : 0, guards: (guards / lines) * 100, fmt: mean > 0 ? sd / mean : null };
}

const sub = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
const byDate = (xs: readonly CorpusSample[]) => [...xs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

interface Extras {
  /** G: recent minus older, repo-wide. */
  dupChange: number | null;
  guardChange: number | null;
  /** B: per-author shift (sample-weighted mean over authors with >= AUTHOR_MIN diffs). */
  authDocUniform: number | null;
  authTry: number | null;
  authComments: number | null;
  authFmt: number | null;
  authGuards: number | null;
  authors: number;
}

async function extrasOf(base: string, samples: readonly CorpusSample[]): Promise<Extras> {
  const sorted = byDate(samples);
  const half = Math.floor(sorted.length / 2);
  const eo = extraOf(sorted.slice(0, half));
  const er = extraOf(sorted.slice(half));
  // Authors of the sampled commits, from the prepared file.
  const authorOf = new Map<string, string>();
  const pf = join(PREPARED_DIR, base);
  if (existsSync(pf)) {
    const p = JSON.parse(readFileSync(pf, 'utf8')) as { commits: Array<{ sha: string; author: string }> };
    for (const c of p.commits) authorOf.set(c.sha, c.author);
  }
  const groups = new Map<string, CorpusSample[]>();
  for (const smp of samples) {
    const a = authorOf.get(smp.sha);
    if (!a) continue;
    const g = groups.get(a) ?? [];
    g.push(smp);
    groups.set(a, g);
  }
  const acc: Record<'doc' | 'tr' | 'com' | 'fmt' | 'gu', [number, number]> = { doc: [0, 0], tr: [0, 0], com: [0, 0], fmt: [0, 0], gu: [0, 0] };
  let authors = 0;
  const add = (k: keyof typeof acc, v: number | null, w: number) => {
    if (v === null || !Number.isFinite(v)) return;
    acc[k][0] += v * w;
    acc[k][1] += w;
  };
  for (const g of groups.values()) {
    if (g.length < AUTHOR_MIN) continue;
    authors++;
    const gs = byDate(g);
    const h = Math.floor(gs.length / 2);
    const [o, r] = [await measureSamples(gs.slice(0, h)), await measureSamples(gs.slice(h))];
    const [xo, xr] = [extraOf(gs.slice(0, h)), extraOf(gs.slice(h))];
    add('doc', sub(r.docUniform, o.docUniform), g.length);
    add('tr', sub(r.tryShare, o.tryShare), g.length);
    add('com', sub(r.comments, o.comments), g.length);
    add('fmt', sub(xr.fmt, xo.fmt), g.length);
    add('gu', sub(xr.guards, xo.guards), g.length);
  }
  const mean = (k: keyof typeof acc) => (acc[k][1] > 0 ? acc[k][0] / acc[k][1] : null);
  return {
    dupChange: sub(er.dup, eo.dup),
    guardChange: sub(er.guards, eo.guards),
    authDocUniform: mean('doc'),
    authTry: mean('tr'),
    authComments: mean('com'),
    authFmt: mean('fmt'),
    authGuards: mean('gu'),
    authors,
  };
}

const EXTRA_IDS = ['dupChange', 'guardChange', 'authDocUniform', 'authTry', 'authComments', 'authFmt', 'authGuards'] as const;
const EXTRA_DIR = '.cache/estimate/code-extra';

async function extrasAll(): Promise<Map<string, Extras>> {
  mkdirSync(EXTRA_DIR, { recursive: true });
  const out = new Map<string, Extras>();
  for (const f of readdirSync(CORPUS_DIR).filter((x) => x.endsWith('.json')).sort()) {
    const cached = join(EXTRA_DIR, f);
    const c = JSON.parse(readFileSync(join(CORPUS_DIR, f), 'utf8')) as { name: string; samples: CorpusSample[] };
    let e: Extras;
    if (existsSync(cached)) e = JSON.parse(readFileSync(cached, 'utf8')) as Extras;
    else {
      e = await extrasOf(f, c.samples);
      writeFileSync(cached, JSON.stringify(e));
    }
    out.set(c.name.toLowerCase(), e);
  }
  return out;
}

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '–');
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '–');

async function main(): Promise<void> {
  const measured = await measureAll();
  const extras = await extrasAll();
  const rows = loadRepoRows(DIR);
  const withCode: RepoRow[] = [];
  for (const r of rows) {
    const m = measured.get(r.name.toLowerCase());
    if (!m || m.samples < MIN_SAMPLES) continue;
    for (const id of STRUCT_IDS) {
      r.values[`chg_${id}`] = m.change[id];
      r.values[`lvl_${id}`] = m.recent[id];
    }
    const x = extras.get(r.name.toLowerCase());
    for (const id of EXTRA_IDS) r.values[id] = x ? x[id] : null;
    withCode.push(r);
  }
  const train = withCode.filter((r) => r.split === 'train');
  const test = withCode.filter((r) => r.split === 'test');
  const groups = (xs: RepoRow[]) => ['old-human', 'modern-low', 'mixed', 'ai-heavy'].map((g) => `${g} ${String(xs.filter((r) => r.group === g).length)}`).join(', ');
  console.log(`repos with code measured (>= ${String(MIN_SAMPLES)} samples): train ${String(train.length)} (${groups(train)}), test ${String(test.length)} (${groups(test)})`);

  // Single signals first (training repos only): does any code measure separate AI-heavy from modern-low?
  console.log('\nsingle code signals, AUC AI-heavy vs modern-low (training repos):');
  const single = [...STRUCT_IDS.flatMap((id) => [`chg_${id}`, `lvl_${id}`]), ...EXTRA_IDS];
  for (const id of single) {
    const v = (g: string) => train.filter((r) => r.group === g).map((r) => r.values[id]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    console.log(`  ${id.padEnd(18)} ${f3(auc(v('ai-heavy'), v('modern-low')))} (n ${String(v('ai-heavy').length)} / ${String(v('modern-low').length)})`);
  }
  console.log(`  (authors with >= ${String(AUTHOR_MIN)} sampled diffs: ${String(train.filter((r) => (extras.get(r.name.toLowerCase())?.authors ?? 0) > 0).length)} training repos have one or more)`);

  // The site's config (docs/accuracy-progress.md step 1.3), with and without code signals.
  const compact = ['aiShare', 'textCommits', 'textPrs', 'cOver85', 'pP75', 'quickSuccession', 'bodyShare', 'bulletBodies', 'agentWords', 'prTemplate', 'shiftPace'];
  const chg = STRUCT_IDS.map((id) => `chg_${id}`);
  const lvl = STRUCT_IDS.map((id) => `lvl_${id}`);
  const configs: Config[] = [];
  for (const lambda of [1, 3, 10]) {
    configs.push({ name: `site signals / λ ${String(lambda)}`, ids: compact, weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ code change / λ ${String(lambda)}`, ids: [...compact, ...chg], weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ code level / λ ${String(lambda)}`, ids: [...compact, ...lvl], weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ code both / λ ${String(lambda)}`, ids: [...compact, ...chg, ...lvl], weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ per-author shift (B) / λ ${String(lambda)}`, ids: [...compact, 'authDocUniform', 'authTry', 'authComments', 'authFmt', 'authGuards'], weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ duplication, guards (G) / λ ${String(lambda)}`, ids: [...compact, 'dupChange', 'guardChange'], weighting: 'current', mixed: 'drop', lambda });
    configs.push({ name: `+ B + G / λ ${String(lambda)}`, ids: [...compact, ...EXTRA_IDS], weighting: 'current', mixed: 'drop', lambda });
  }
  console.log('\nout of fold on training repos with code (same folds as the site model):');
  console.log('config | AUC | modern-low avg @70-80% caught | modern-low @75% | mixed @75%');
  const res = configs.map((cfg) => ({ cfg, r: opResult(oof(train, cfg)) }));
  for (const { cfg, r } of res) console.log(`${cfg.name} | ${f3(r.auc)} | ${pct(r.mlAvg)} | ${pct(r.ml75)} | ${pct(r.mixed75)}`);
  const base = res.filter((x) => x.cfg.name.startsWith('site')).sort((a, b) => a.r.mlAvg - b.r.mlAvg || b.r.auc - a.r.auc)[0];
  const code = res.filter((x) => !x.cfg.name.startsWith('site')).sort((a, b) => a.r.mlAvg - b.r.mlAvg || b.r.auc - a.r.auc)[0];
  if (!base || !code) return;
  console.log(`\nbest without code: ${base.cfg.name} (AUC ${f3(base.r.auc)}, modern-low avg ${pct(base.r.mlAvg)}); best with code: ${code.cfg.name} (AUC ${f3(code.r.auc)}, modern-low avg ${pct(code.r.mlAvg)})`);
  const summary: Record<string, unknown> = { train: train.length, test: test.length, base: { name: base.cfg.name, ...base.r }, code: { name: code.cfg.name, ...code.r } };

  if (process.env.TEST === '1') {
    // Held-out: each config fitted on the training repos with code, its threshold set to catch 78%
    // of AI-heavy training repos out of fold (as the site), then scored on the test repos with code.
    const held = (cfg: Config) => {
      const o = oof(train, cfg);
      const t = thresholdFor([...o].filter(([r]) => r.group === 'ai-heavy').map(([, x]) => x), 0.78);
      const fit = fitConfig(train, cfg);
      const s = new Map<RepoRow, number>();
      for (const r of test) s.set(r, logitOf(fit, r));
      const of = (g: string) => test.filter((r) => r.group === g).map((r) => s.get(r) ?? 0);
      const rate = (xs: number[]) => (xs.length > 0 ? xs.filter((x) => x >= t).length / xs.length : Number.NaN);
      return { auc: opResult(s).auc, ai: rate(of('ai-heavy')), ml: rate(of('modern-low')), mixed: rate(of('mixed')), old: rate(of('old-human')) };
    };
    const hb = held(base.cfg);
    const hc = held(code.cfg);
    console.log('\n## Test repos with code measured (scored once)');
    console.log(`without code: AUC ${f3(hb.auc)}; AI-heavy caught ${pct(hb.ai)}, modern-low flagged ${pct(hb.ml)}, mixed ${pct(hb.mixed)}, old ${pct(hb.old)}`);
    console.log(`with code:    AUC ${f3(hc.auc)}; AI-heavy caught ${pct(hc.ai)}, modern-low flagged ${pct(hc.ml)}, mixed ${pct(hc.mixed)}, old ${pct(hc.old)}`);
    summary.heldOut = { without: hb, with: hc };
  }
  writeFileSync('.cache/estimate/code-eval.json', JSON.stringify(summary, null, 1));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? (e.stack ?? e.message) : 'failed');
  process.exit(1);
});
