/**
 * `npx tsx scripts/estimate/prepare.ts`: turn each saved scan into a small per-repo file that
 * training reads instead of the scan. ONE scan in memory at a time (the full scans are hundreds
 * of MB together and ran the laptop out of memory before). Resumable: a prepared file with the
 * current PREP_VERSION is skipped.
 *
 * Reads   .cache/estimate/scans/*.json (training pool) and ../research/state-of-ai-2026-12/scans
 *         (the 50-repo check, test only)
 * Writes  .cache/estimate/prepared/<owner__repo>.json: proof summary, the old pattern signals,
 *         and every commit message / PR text with its label (tier A/B proof on that item) and tool.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  agentBranchShare,
  analyze,
  evidenceByItem,
  strongDeclaredShare,
  extractFeatures,
  isWork,
  type Evidence,
  type Features,
  type Report,
  type ScanData,
} from '../../src/engine/index';
import { ADOPTION_DIR } from './adoption';
import { CACHE_DIR, CANDIDATES_FILE, MODERN_FILE, MORE_FILE, RESEARCH_DIR, SCANS_DIR, type Candidate } from './collect';

export const PREPARED_DIR = join(CACHE_DIR, 'prepared');
/** Bump when the prepared shape or what goes into it changes: every repo is prepared again. */
export const PREP_VERSION = 3;

export type Source = Candidate['group'] | 'check';

export interface PreparedCommit {
  sha: string;
  text: string;
  date: string;
  author: string;
  additions: number | null;
  deletions: number | null;
  files: number | null;
  label: 0 | 1;
  tool: string | null;
}

export interface PreparedPr {
  number: number;
  text: string;
  date: string;
  bot: boolean;
  branch: string;
  label: 0 | 1;
  tool: string | null;
}

export interface Prepared {
  version: number;
  name: string;
  owner: string;
  source: Source;
  stars: number;
  /** Newest committed date among sampled commits ('' when none). */
  newest: string;
  declared: number;
  commitsShare: number;
  prsShare: number;
  /** Declared share without items whose only proof is a ticked disclosure box (the 30% rule uses this). */
  strongShare: number;
  configFiles: number;
  unverified: number;
  branchShare: number;
  branchCount: number;
  authors: number;
  features: Features;
  /** Part 2: change-vs-own-past signals that need the whole scan (null until computed). */
  change: Record<string, number | null> | null;
  commits: PreparedCommit[];
  prs: PreparedPr[];
}

export function preparedFile(name: string): string {
  return join(PREPARED_DIR, `${name.replace('/', '__')}.json`);
}

const share = (h: Report['headline']['commits']) => (h.sampleSize > 0 ? h.declared / h.sampleSize : 0);

function firstTool(list: readonly Evidence[] | undefined): string | null {
  if (!list || list.length === 0) return null;
  const a = list.find((e) => e.tier === 'A');
  return (a ?? list[0])?.tool ?? null;
}

export function prepareScan(scan: ScanData, source: Source, stars: number): Prepared {
  const report = analyze(scan);
  const byCommit = evidenceByItem(report.evidence, 'commit');
  const byPr = evidenceByItem(report.evidence, 'pr');
  const work = scan.commits.filter(isWork);
  const authors = new Set(work.map((c) => (c.author?.user?.login ?? c.author?.email ?? c.author?.name ?? '?').toLowerCase()));
  const branches = agentBranchShare(scan);
  return {
    version: PREP_VERSION,
    name: scan.repo.nameWithOwner,
    owner: scan.repo.owner.toLowerCase(),
    source,
    stars,
    newest: scan.commits.reduce((m, x) => (x && x.committedDate > m ? x.committedDate : m), ''),
    declared: Math.max(share(report.headline.commits), share(report.headline.prs)),
    commitsShare: share(report.headline.commits),
    prsShare: share(report.headline.prs),
    strongShare: strongDeclaredShare(report),
    configFiles: report.repoEvidence.length,
    unverified: report.unverified.length,
    branchShare: branches.share,
    branchCount: branches.count,
    authors: authors.size,
    features: extractFeatures(scan),
    change: null,
    commits: work.map((c) => {
      const ev = byCommit.get(c.sha);
      return {
        sha: c.sha,
        text: c.message.slice(0, 3000),
        date: c.authoredDate,
        author: (c.author?.user?.login ?? c.author?.email ?? c.author?.name ?? '?').toLowerCase(),
        additions: typeof c.additions === 'number' ? c.additions : null,
        deletions: typeof c.deletions === 'number' ? c.deletions : null,
        files: typeof c.changedFiles === 'number' ? c.changedFiles : null,
        label: ev ? 1 : 0,
        tool: firstTool(ev),
      };
    }),
    prs: scan.prs
      .filter((p) => p !== null)
      .map((p) => {
        const ev = byPr.get(p.number);
        return {
          number: p.number,
          text: `${p.title}\n\n${(p.body ?? '').slice(0, 6000)}`,
          date: p.mergedAt ?? '',
          bot: p.author?.__typename === 'Bot',
          branch: p.headRefName,
          label: ev ? 1 : 0,
          tool: firstTool(ev),
        };
      }),
  };
}

export function loadCandidates(): Map<string, Candidate> {
  const lists = [CANDIDATES_FILE, MODERN_FILE, MORE_FILE].filter((f) => existsSync(f));
  const all = lists.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Candidate[]);
  return new Map(all.map((c) => [c.nameWithOwner.toLowerCase(), c]));
}

export function checkRepos(): string[] {
  return readFileSync(join(RESEARCH_DIR, 'repos.txt'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[1] ?? '')
    .filter((r) => r.includes('/'));
}

function isCurrent(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    const head = readFileSync(file, 'utf8').slice(0, 40);
    return head.includes(`"version":${String(PREP_VERSION)},`);
  } catch {
    return false;
  }
}

function main(): void {
  mkdirSync(PREPARED_DIR, { recursive: true });
  const byName = loadCandidates();
  let done = 0;
  let skipped = 0;
  const jobs: Array<{ file: string; source: Source; stars: number }> = [];
  for (const f of readdirSync(SCANS_DIR).filter((x) => x.endsWith('.json'))) {
    const name = f.replace(/\.json$/, '').replace('__', '/').toLowerCase();
    const c = byName.get(name);
    if (c) jobs.push({ file: join(SCANS_DIR, f), source: c.group, stars: c.stars });
  }
  for (const repo of checkRepos()) {
    const file = join(RESEARCH_DIR, 'scans', `${repo.replace('/', '__')}.json`);
    if (existsSync(file)) jobs.push({ file, source: 'check', stars: 0 });
  }
  for (const job of jobs) {
    const base = job.file.split(/[\\/]/).pop() ?? '';
    const out = join(PREPARED_DIR, base);
    if (isCurrent(out)) {
      skipped++;
      continue;
    }
    let scan: ScanData;
    try {
      scan = JSON.parse(readFileSync(job.file, 'utf8')) as ScanData;
    } catch {
      continue;
    }
    // Config-file first-added dates (scripts/estimate/adoption.ts), for scans made before the Worker fetched them.
    const dates = join(ADOPTION_DIR, base);
    if (scan.configHistory === undefined && existsSync(dates)) {
      scan.configHistory = JSON.parse(readFileSync(dates, 'utf8')) as ScanData['configHistory'];
    }
    writeFileSync(out, JSON.stringify(prepareScan(scan, job.source, job.stars)));
    done++;
    if (done % 25 === 0) console.log(`prepared ${String(done)} (${String(skipped)} already done) of ${String(jobs.length)}`);
  }
  console.log(`prepared ${String(done)}, skipped ${String(skipped)}, of ${String(jobs.length)}`);
}

const entry = process.argv[1];
if (entry !== undefined && /prepare\.ts$/.test(entry)) main();
