/**
 * `npx tsx scripts/estimate/code-sample.ts`: the code check's measurements for every prepared repo,
 * so training can test whether the code check helps (part 3). Same sample choice and the same
 * measuring code as the website (src/engine/code-style.ts), same GitHub reads as the Worker
 * (src/worker/diffs.ts: 12 diffs a repo, REST). Only the measurements are written, never code:
 * .cache/estimate/code/<repo>.json. Resumable; waits for the token's hourly reset when it runs low.
 * Run with NODE_OPTIONS=--max-old-space-size=3072 (one prepared file in memory at a time).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_CAPS, diffMetrics, pickCodeSamples, splitDiffs, type CodeSample } from '../../src/engine/index';
import { fetchDiffs } from '../../src/worker/diffs';
import { parseDevVars } from '../dev-node';
import { CACHE_DIR } from './collect';
import { PREPARED_DIR, type Prepared } from './prepare';

export const CODE_DIR = join(CACHE_DIR, 'code');

export function codeFile(preparedBase: string): string {
  return join(CODE_DIR, preparedBase);
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitForReset(token: string): Promise<void> {
  for (;;) {
    const res = await fetch('https://api.github.com/rate_limit', { headers: { authorization: `bearer ${token}`, 'user-agent': 'provably-estimate' } });
    const j = (await res.json()) as { resources?: { core?: { remaining: number; reset: number } } };
    const core = j.resources?.core;
    if (!core || core.remaining >= 1000) return;
    const ms = Math.max(30_000, core.reset * 1000 - Date.now() + 5_000);
    console.log(`  REST requests left: ${String(core.remaining)}; waiting ${String(Math.round(ms / 60_000))} min for the reset`);
    await wait(ms);
  }
}

async function main(): Promise<void> {
  const vars = existsSync('.dev.vars') ? parseDevVars(readFileSync('.dev.vars', 'utf8')) : {};
  const token = vars.GITHUB_TOKEN ?? '';
  if (!token) throw new Error('No GITHUB_TOKEN in .dev.vars');
  mkdirSync(CODE_DIR, { recursive: true });
  const files = readdirSync(PREPARED_DIR).filter((f) => f.endsWith('.json'));
  let done = 0;
  let fetched = 0;
  let nextFile = 0;
  // Three repos at a time (12 diffs each, 6 at a time): about the token's 5,000 requests an hour.
  const worker = async () => {
  while (nextFile < files.length) {
    const base = files[nextFile++] ?? '';
    done++;
    const out = codeFile(base);
    if (existsSync(out)) continue;
    const p = JSON.parse(readFileSync(join(PREPARED_DIR, base), 'utf8')) as Prepared;
    const [owner, name] = p.name.split('/');
    const picks = pickCodeSamples(p.commits, CODE_CAPS.samples);
    if (!owner || !name || picks.length === 0) {
      writeFileSync(out, '[]');
      continue;
    }
    const r = await fetchDiffs({ token, fetch, timeoutMs: 30_000 }, owner, name, picks.map((c) => c.sha));
    if (r.remaining !== null && r.remaining < 600) {
      // Ran low part-way: do not write a partial result; wait and redo this repo.
      await waitForReset(token);
      if (!r.complete) {
        const again = await fetchDiffs({ token, fetch, timeoutMs: 30_000 }, owner, name, picks.map((c) => c.sha));
        if (!again.complete && again.samples === 0) continue;
        Object.assign(r, again);
      }
    }
    const diffs = splitDiffs(new TextDecoder().decode(r.bytes));
    const samples: CodeSample[] = [];
    for (const c of picks) {
      const d = diffs.get(c.sha);
      const m = d === undefined ? null : diffMetrics(d);
      if (m) samples.push({ sha: c.sha, date: c.date, ...m });
    }
    writeFileSync(out, JSON.stringify(samples));
    fetched++;
    if (fetched % 25 === 0) console.log(`measured ${String(fetched)} repos (${String(done)}/${String(files.length)} checked)`);
  }
  };
  await Promise.all([worker(), worker(), worker()]);
  console.log(`done: ${String(fetched)} repos measured`);
}

const entry = process.argv[1];
if (entry !== undefined && /code-sample\.ts$/.test(entry)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
