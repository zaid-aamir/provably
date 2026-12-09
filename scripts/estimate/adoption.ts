/**
 * `npx tsx scripts/estimate/adoption.ts`: when each AI config file was first added, for the repos
 * scanned before the Worker fetched it (December 2026). Same GitHub queries as the Worker
 * (src/worker/scan.ts, 2 calls a repo). One scan in memory at a time; resumable (a repo with a
 * file in .cache/estimate/adoption/ is skipped). prepare.ts merges the dates into each scan.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { configFilePaths, type ScanData } from '../../src/engine/index';
import { parseDevVars } from '../dev-node';
import { CACHE_DIR, RESEARCH_DIR, SCANS_DIR } from './collect';

export const ADOPTION_DIR = join(CACHE_DIR, 'adoption');

interface ScanModule {
  configHistoryFor(
    deps: { token: string; fetch: typeof fetch; timeoutMs?: number },
    owner: string,
    name: string,
    head: string,
    paths: readonly string[],
  ): Promise<Array<{ path: string; sha: string; date: string }> | null>;
}

export function adoptionFile(scanBase: string): string {
  return join(ADOPTION_DIR, scanBase);
}

async function main(): Promise<void> {
  const vars = existsSync('.dev.vars') ? parseDevVars(readFileSync('.dev.vars', 'utf8')) : {};
  const token = vars.GITHUB_TOKEN ?? '';
  if (!token) throw new Error('No GITHUB_TOKEN in .dev.vars');
  mkdirSync(ADOPTION_DIR, { recursive: true });
  const path: string = '../../src/worker/scan.ts';
  const scanModule = (await import(path)) as ScanModule;
  const files = [
    ...readdirSync(SCANS_DIR).filter((f) => f.endsWith('.json')).map((f) => join(SCANS_DIR, f)),
    ...readdirSync(join(RESEARCH_DIR, 'scans')).filter((f) => f.endsWith('.json')).map((f) => join(RESEARCH_DIR, 'scans', f)),
  ];
  let done = 0;
  let fetched = 0;
  for (const file of files) {
    const base = basename(file);
    const out = adoptionFile(base);
    done++;
    if (existsSync(out)) continue;
    const scan = JSON.parse(readFileSync(file, 'utf8')) as ScanData;
    const paths = configFilePaths(scan);
    if (paths.length === 0 || !scan.repo.headSha) {
      writeFileSync(out, '[]');
      continue;
    }
    let history: Awaited<ReturnType<ScanModule['configHistoryFor']>> = null;
    try {
      history = await scanModule.configHistoryFor({ token, fetch, timeoutMs: 30_000 }, scan.repo.owner, scan.repo.name, scan.repo.headSha, paths);
    } catch (e) {
      console.log(`  ${scan.repo.nameWithOwner}: ${e instanceof Error ? e.message : 'failed'}`);
      continue; // retried on the next run
    }
    if (history === null) continue;
    writeFileSync(out, JSON.stringify(history));
    fetched++;
    if (fetched % 25 === 0) console.log(`dated ${String(fetched)} repos (${String(done)}/${String(files.length)} checked)`);
  }
  console.log(`done: ${String(fetched)} repos dated`);
}

const entry = process.argv[1];
if (entry !== undefined && /adoption\.ts$/.test(entry)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
