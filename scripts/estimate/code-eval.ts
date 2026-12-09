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
 * Uses ITEMSCORES_DIR (default the PU dump the site's model was made from).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORPUS_DIR, type CorpusSample } from './code-corpus';
import { repoStructure, STRUCT_IDS, type StructValues } from './code-structure';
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
    let m: Measured | null = null;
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

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '–');
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : '–');

async function main(): Promise<void> {
  const measured = await measureAll();
  const rows = loadRepoRows(DIR);
  const withCode: RepoRow[] = [];
  for (const r of rows) {
    const m = measured.get(r.name.toLowerCase());
    if (!m || m.samples < MIN_SAMPLES) continue;
    for (const id of STRUCT_IDS) {
      r.values[`chg_${id}`] = m.change[id];
      r.values[`lvl_${id}`] = m.recent[id];
    }
    withCode.push(r);
  }
  const train = withCode.filter((r) => r.split === 'train');
  const test = withCode.filter((r) => r.split === 'test');
  const groups = (xs: RepoRow[]) => ['old-human', 'modern-low', 'mixed', 'ai-heavy'].map((g) => `${g} ${String(xs.filter((r) => r.group === g).length)}`).join(', ');
  console.log(`repos with code measured (>= ${String(MIN_SAMPLES)} samples): train ${String(train.length)} (${groups(train)}), test ${String(test.length)} (${groups(test)})`);

  // Single signals first (training repos only): does any code measure separate AI-heavy from modern-low?
  console.log('\nsingle code signals, AUC AI-heavy vs modern-low (training repos):');
  for (const id of STRUCT_IDS) {
    for (const k of ['chg', 'lvl'] as const) {
      const v = (g: string) => train.filter((r) => r.group === g).map((r) => r.values[`${k}_${id}`]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      console.log(`  ${`${k}_${id}`.padEnd(18)} ${f3(auc(v('ai-heavy'), v('modern-low')))} (n ${String(v('ai-heavy').length)} / ${String(v('modern-low').length)})`);
    }
  }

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
