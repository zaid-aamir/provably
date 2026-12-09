/**
 * `npx tsx scripts/estimate/depth-check.ts`: part 3's check of the scan depths on 5 real repos.
 * Runs the REAL Worker routes (handleRequest, in-memory KV, fresh for every run so each is a
 * cache miss) and the REAL browser loading code (src/web/report/deeper.ts), then analyzes with
 * the shipped models. Records time, GitHub calls and points, and the verdict per depth, and
 * writes the "Scan depth check" section of docs/estimate-validation.md (between markers).
 * Live GitHub calls: needs the token in .dev.vars (never printed).
 *
 * Every scan is saved in .cache/estimate/depth-scans/. `REANALYZE=1` re-analyzes those saved scans
 * with the current models (no GitHub calls) and prints the estimate per depth, e.g. after retraining.
 * `RUNS=Standard,Deep,Max` limits the runs.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, decodeTextModel, VERDICT_LABEL, type ScanData, type TextModelFile } from '../../src/engine/index';
import type { ScanSettings } from '../../src/web/scan-settings';
import { parseDevVars } from '../dev-node';

const REPOS = ['fastapi/fastapi', 'astral-sh/uv', 'facebook/react', 'sst/opencode', 'oven-sh/bun'];
const ALL_RUNS: Array<{ label: string; settings: ScanSettings }> = [
  { label: 'Standard', settings: { depth: 'standard', code: false } },
  { label: 'Deep', settings: { depth: 'deep', code: false } },
  { label: 'Max', settings: { depth: 'max', code: false } },
  { label: 'Deep + code check', settings: { depth: 'deep', code: true } },
];
const RUNS = process.env.RUNS ? ALL_RUNS.filter((r) => (process.env.RUNS ?? '').split(',').includes(r.label)) : ALL_RUNS;
const SCANS_DIR = '.cache/estimate/depth-scans';
const scanFile = (repo: string, run: string) => join(SCANS_DIR, `${repo.replace('/', '__')}__${run.replace(/\W+/g, '-')}.json`);
const DOC = 'docs/estimate-validation.md';
const START = '<!-- depth-check:start -->';
const END = '<!-- depth-check:end -->';

interface Row {
  repo: string;
  run: string;
  seconds: number;
  commits: number;
  prs: number;
  calls: number;
  points: number | null;
  restCalls: number;
  codeSamples: number;
  stopped: string | null;
  verdict: string;
  share: string;
}

/** GraphQL points left and the reset time, from GitHub's /rate_limit (free: it costs no points). */
async function graphqlLeft(token: string): Promise<{ remaining: number; reset: number } | null> {
  try {
    const res = await fetch('https://api.github.com/rate_limit', { headers: { authorization: `bearer ${token}`, 'user-agent': 'provably-estimate' } });
    const j = (await res.json()) as { resources?: { graphql?: { remaining: number; reset: number } } };
    return j.resources?.graphql ?? null;
  } catch {
    return null;
  }
}

/** Worker and browser modules, loaded by path so this script's type check does not need Cloudflare's types. */
interface Modules {
  handleRequest(request: Request, env: unknown, ctx: unknown, deps: { limiters: unknown }): Promise<Response>;
  MemoryKV: new () => { asKV(): unknown };
  createLimiters(): unknown;
  deepen(scan: ScanData, settings: ScanSettings, fetchImpl: (input: string, init?: RequestInit) => Promise<Response>, signal: AbortSignal, onProgress: () => void): Promise<ScanData>;
}

async function load<T>(relative: string): Promise<T> {
  const path: string = relative; // a variable, so TypeScript does not follow the import
  return (await import(path)) as T;
}

/** Re-analyze the saved scans with the current models (no GitHub calls). */
function reanalyze(): void {
  const textModel = decodeTextModel(JSON.parse(readFileSync('src/engine/text-model.json', 'utf8')) as TextModelFile);
  const out: Array<{ repo: string; run: string; commits: number; percent: number; reasons: string[] }> = [];
  for (const f of readdirSync(SCANS_DIR).filter((x) => x.endsWith('.json')).sort()) {
    const scan = JSON.parse(readFileSync(join(SCANS_DIR, f), 'utf8')) as ScanData;
    const e = analyze(scan, { textModel }).estimate;
    const [owner, name, run] = f.replace(/\.json$/, '').split('__');
    out.push({ repo: `${owner ?? ''}/${name ?? ''}`, run: run ?? '', commits: scan.commits.length, percent: e.percent, reasons: e.reasons.map((r) => `${r.direction === 'up' ? '+' : '-'} ${r.text}`) });
    console.log(`${owner ?? ''}/${name ?? ''} | ${run ?? ''} | ${String(scan.commits.length)} commits | ${String(e.percent)}%`);
  }
  writeFileSync('.cache/estimate/depth-reanalyze.json', JSON.stringify(out, null, 1));
}

async function main(): Promise<void> {
  if (process.env.REANALYZE === '1') {
    reanalyze();
    return;
  }
  mkdirSync(SCANS_DIR, { recursive: true });
  const { handleRequest } = await load<Pick<Modules, 'handleRequest'>>('../../src/worker/index.ts');
  const { MemoryKV } = await load<Pick<Modules, 'MemoryKV'>>('../../src/worker/memory-kv.ts');
  const { createLimiters } = await load<Pick<Modules, 'createLimiters'>>('../../src/worker/ratelimit.ts');
  const { deepen } = await load<Pick<Modules, 'deepen'>>('../../src/web/report/deeper.ts');
  const vars = parseDevVars(readFileSync('.dev.vars', 'utf8'));
  if (!vars.GITHUB_TOKEN) throw new Error('No GITHUB_TOKEN in .dev.vars');
  const textModel = decodeTextModel(JSON.parse(readFileSync('src/engine/text-model.json', 'utf8')) as TextModelFile);
  const rows: Row[] = [];
  for (const repo of REPOS) {
    for (const run of RUNS) {
      const env = { REPORTS: new MemoryKV().asKV(), GITHUB_TOKEN: vars.GITHUB_TOKEN };
      const pending: Array<Promise<unknown>> = [];
      const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} };
      const limiters = createLimiters();
      let restCalls = 0;
      const fetchImpl = async (input: string, init?: RequestInit) => {
        if (input.startsWith('/api/code')) restCalls += new URL(`http://local${input}`).searchParams.get('shas')?.split(',').length ?? 0;
        return handleRequest(new Request(`http://local${input}`, { ...init, headers: { ...(init?.headers as Record<string, string>), 'cf-connecting-ip': '127.0.0.1' } }), env, ctx, { limiters });
      };
      let before = await graphqlLeft(vars.GITHUB_TOKEN);
      if (before && before.remaining < 1800) {
        // Leave room: wait for the hourly reset rather than measure a scan that hits the reserve.
        const ms = Math.max(30_000, before.reset * 1000 - Date.now() + 5_000);
        console.log(`  GraphQL points left ${String(before.remaining)}; waiting ${String(Math.round(ms / 60_000))} min for the reset`);
        await new Promise((r) => setTimeout(r, ms));
        before = await graphqlLeft(vars.GITHUB_TOKEN);
      }
      const t0 = Date.now();
      const res = await fetchImpl(`/api/scan?repo=${encodeURIComponent(repo)}`);
      if (!res.ok) {
        console.log(`${repo} ${run.label}: scan failed ${String(res.status)}`);
        continue;
      }
      const base = (await res.json()) as ScanData;
      const scan = await deepen(base, run.settings, fetchImpl, new AbortController().signal, () => undefined);
      const seconds = (Date.now() - t0) / 1000;
      await Promise.all(pending);
      writeFileSync(scanFile(repo, run.label), JSON.stringify(scan));
      const report = analyze(scan, { textModel });
      const e = report.estimate;
      const after = await graphqlLeft(vars.GITHUB_TOKEN);
      // Exact when no hourly reset fell inside the scan; otherwise null.
      const points = before && after && before.reset === after.reset ? before.remaining - after.remaining : null;
      const row: Row = {
        repo,
        run: run.label,
        seconds,
        commits: scan.commits.length,
        prs: scan.prs.length,
        calls: scan.limits.githubCalls,
        points,
        restCalls,
        codeSamples: (scan.codeSamples ?? []).length,
        stopped: scan.depth?.stopped ?? null,
        verdict: `${VERDICT_LABEL[e.verdict]} (${String(e.percent)}%)`,
        share: e.share ? `${String(Math.round(e.share.low * 100))}–${String(Math.round(e.share.high * 100))}%` : '–',
      };
      rows.push(row);
      console.log(
        `${repo} | ${run.label} | ${seconds.toFixed(1)} s | ${String(row.commits)} commits, ${String(row.prs)} PRs | ${String(row.calls)} calls, ${points === null ? '?' : String(points)} points${restCalls ? `, ${String(restCalls)} REST` : ''} | ${row.verdict} ${row.share}${row.stopped ? ` | stopped: ${row.stopped}` : ''}`,
      );
    }
  }
  writeFileSync('.cache/estimate/depth-check.json', JSON.stringify(rows, null, 1));

  const avg = (run: string, f: (r: Row) => number) => {
    const xs = rows.filter((r) => r.run === run && r.points !== null);
    return xs.length > 0 ? xs.reduce((s, r) => s + f(r), 0) / xs.length : Number.NaN;
  };
  const summary = RUNS.map(
    (r) =>
      `| ${r.label} | ${avg(r.label, (x) => x.seconds).toFixed(0)} s | ${avg(r.label, (x) => x.commits).toFixed(0)} | ${avg(r.label, (x) => x.points ?? 0).toFixed(0)} | ${avg(r.label, (x) => x.restCalls).toFixed(0)} | ${String(Math.floor(5000 / Math.max(1, avg(r.label, (x) => x.points ?? 0))))} |`,
  ).join('\n');
  const table = rows
    .map((r) => `| ${r.repo} | ${r.run} | ${r.seconds.toFixed(0)} s | ${String(r.commits)} / ${String(r.prs)} | ${String(r.calls)} / ${r.points === null ? '?' : String(r.points)} | ${r.codeSamples > 0 ? String(r.codeSamples) : '–'} | ${r.verdict} | ${r.share} |`)
    .join('\n');
  const section = `${START}
## Scan depth check (${new Date().toISOString().slice(0, 10)})

Five real repos, each scanned fresh (empty cache) at every depth through the real Worker routes and the
browser's loading code, then analysed with the shipped models. Points = GitHub GraphQL points (the token has
5,000 an hour); the code check also uses 12 REST requests (a separate 5,000 an hour). Since round 2 the
estimate reads only the newest 500 commits / 200 PRs at every depth, so it should not change with depth.

| Depth | Mean time | Mean commits read | Mean GraphQL points | REST requests | Scans like this per hour on one token |
|---|---|---|---|---|---|
${summary}

| Repo | Depth | Time | Commits / PRs | Calls / points | Code samples | Verdict | AI-share range |
|---|---|---|---|---|---|---|---|
${table}
${END}`;
  let doc = existsSync(DOC) ? readFileSync(DOC, 'utf8') : '';
  const a = doc.indexOf(START);
  const b = doc.indexOf(END);
  doc = a >= 0 && b > a ? doc.slice(0, a) + section + doc.slice(b + END.length) : `${doc.trimEnd()}\n\n${section}\n`;
  writeFileSync(DOC, doc);
  console.log(`wrote the depth check into ${DOC}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'failed');
  process.exit(1);
});
