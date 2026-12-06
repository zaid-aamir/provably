/**
 * `npx tsx scripts/estimate/collect.ts`: gather real repos to tune the AI estimate on.
 * Live GitHub calls (token from .dev.vars, never printed). Resumable: finished scans are kept in
 * .cache/estimate/scans/ (gitignored) and skipped on the next run.
 *
 * Groups (labels are decided later by train.ts from each scan, not here):
 *   human  well-known repos with no push after 2021-05-31 (GitHub search `pushed:<2021-06-01`)
 *   ai     recent repos found by GitHub commit search for AI tool signatures
 *          (kept as AI-heavy when >= 30% of sampled commits or merged PRs carry tier A/B proof)
 *   mixed  recent repos from the same searches with a little declared AI use (0% < share < 30%)
 *
 * Every scan uses the real scan code (src/worker/scan.ts), so it stays inside the 40-call budget.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseDevVars } from '../dev-node';

export const CACHE_DIR = resolve('.cache/estimate');
export const SCANS_DIR = join(CACHE_DIR, 'scans');
export const CANDIDATES_FILE = join(CACHE_DIR, 'candidates.json');

export interface Candidate {
  nameWithOwner: string;
  group: 'human' | 'ai';
  stars: number;
  commits: number | null;
}

interface ScanModule {
  scanRepo(
    owner: string,
    name: string,
    deps: { token: string; fetch: typeof fetch; timeoutMs?: number },
  ): Promise<{ ok: true; body: string } | { ok: false; status: number; error: { code: string; message: string; retryAfterSeconds?: number } }>;
}

async function load<T>(relative: string): Promise<T> {
  const path: string = relative; // a variable, so TypeScript does not follow the Workers-typed import
  return (await import(path)) as T;
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export function scanFile(nameWithOwner: string): string {
  return join(SCANS_DIR, `${nameWithOwner.replace('/', '__')}.json`);
}

function token(): string {
  const vars = existsSync('.dev.vars') ? parseDevVars(readFileSync('.dev.vars', 'utf8')) : {};
  const t = vars.GITHUB_TOKEN ?? '';
  if (!t) throw new Error('No GITHUB_TOKEN in .dev.vars');
  return t;
}

function headers(t: string): Record<string, string> {
  return {
    authorization: `Bearer ${t}`,
    'user-agent': 'provably-estimate-tuning',
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
}

async function graphql<T>(t: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { ...headers(t), 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: T; errors?: unknown };
      if (json.data) return json.data;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw new Error('GraphQL call failed');
}

/* ---------- human candidates ---------- */

const NOT_SOFTWARE = /awesome|interview|book|tutorial|course|cheat|guide|list|resources|notes|dotfiles|roadmap/i;

async function humanCandidates(t: string): Promise<Candidate[]> {
  const queries = [
    'stars:>3000 pushed:<2021-06-01 archived:true fork:false',
    'stars:>3000 pushed:<2021-06-01 archived:false fork:false',
    'stars:800..3000 pushed:<2021-06-01 fork:false',
  ];
  const out: Candidate[] = [];
  for (const q of queries) {
    const data = await graphql<{
      search: {
        nodes: Array<{
          nameWithOwner?: string;
          stargazerCount?: number;
          primaryLanguage?: { name: string } | null;
          description?: string | null;
          defaultBranchRef?: { target?: { history?: { totalCount: number } } } | null;
        }>;
      };
    }>(
      t,
      `query($q: String!) { search(query: $q, type: REPOSITORY, first: 100) { nodes { ... on Repository {
        nameWithOwner stargazerCount primaryLanguage { name } description
        defaultBranchRef { target { ... on Commit { history { totalCount } } } } } } } }`,
      { q },
    );
    for (const n of data.search.nodes) {
      if (!n.nameWithOwner || !n.primaryLanguage) continue;
      if (NOT_SOFTWARE.test(n.nameWithOwner) || NOT_SOFTWARE.test(n.description ?? '')) continue;
      const commits = n.defaultBranchRef?.target?.history?.totalCount ?? null;
      if (commits === null || commits < 30) continue;
      out.push({ nameWithOwner: n.nameWithOwner, group: 'human', stars: n.stargazerCount ?? 0, commits });
    }
  }
  return out;
}

/* ---------- AI / mixed candidates (commit search) ---------- */

const SIGNATURE_QUERIES = [
  '"noreply@anthropic.com"',
  '"Generated with Claude Code"',
  '"cursoragent@cursor.com"',
  '"copilot-swe-agent"',
  '"chatgpt.com/codex"',
  '"devin-ai-integration"',
  '"noreply@openai.com"',
];

const WINDOWS = ['2025-06-01..2025-10-31', '2025-11-01..2026-03-31', '2026-04-01..2026-11-30'];

async function aiCandidates(t: string): Promise<Candidate[]> {
  const repos = new Map<string, number>();
  for (const sig of SIGNATURE_QUERIES) {
    for (const w of WINDOWS) {
      const q = encodeURIComponent(`${sig} committer-date:${w}`);
      const res = await fetch(`https://api.github.com/search/commits?q=${q}&per_page=100`, { headers: headers(t) });
      await sleep(2500); // search API: 30 requests a minute
      if (!res.ok) continue;
      const json = (await res.json()) as { items?: Array<{ repository?: { full_name?: string; fork?: boolean } }> };
      for (const item of json.items ?? []) {
        const name = item.repository?.full_name;
        if (!name || item.repository?.fork) continue;
        repos.set(name, (repos.get(name) ?? 0) + 1);
      }
    }
  }
  // Size and stars for every candidate, 40 repos per GraphQL call.
  const names = [...repos.keys()];
  const out: Candidate[] = [];
  for (let i = 0; i < names.length; i += 40) {
    const chunk = names.slice(i, i + 40);
    const fields = chunk
      .map((n, j) => {
        const [owner, name] = n.split('/');
        return `r${String(j)}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { nameWithOwner stargazerCount isFork isPrivate defaultBranchRef { target { ... on Commit { history { totalCount } } } } }`;
      })
      .join('\n');
    let data: Record<string, { nameWithOwner: string; stargazerCount: number; isFork: boolean; isPrivate: boolean; defaultBranchRef: { target?: { history?: { totalCount: number } } } | null } | null>;
    try {
      data = await graphql(t, `query { ${fields} }`);
    } catch {
      continue;
    }
    for (const r of Object.values(data)) {
      if (!r || r.isFork || r.isPrivate) continue;
      const commits = r.defaultBranchRef?.target?.history?.totalCount ?? null;
      if (commits === null || commits < 30) continue;
      out.push({ nameWithOwner: r.nameWithOwner, group: 'ai', stars: r.stargazerCount, commits });
    }
  }
  return out;
}

/** At most `perOwner` repos per owner, most-starred first, so no single owner dominates. */
export function spreadOwners(list: Candidate[], perOwner: number): Candidate[] {
  const seen = new Map<string, number>();
  return [...list]
    .sort((a, b) => b.stars - a.stars || a.nameWithOwner.localeCompare(b.nameWithOwner))
    .filter((c) => {
      const owner = (c.nameWithOwner.split('/')[0] ?? '').toLowerCase();
      const n = seen.get(owner) ?? 0;
      if (n >= perOwner) return false;
      seen.set(owner, n + 1);
      return true;
    });
}

async function main(): Promise<void> {
  const t = token();
  mkdirSync(SCANS_DIR, { recursive: true });

  let candidates: Candidate[];
  if (existsSync(CANDIDATES_FILE)) {
    candidates = JSON.parse(readFileSync(CANDIDATES_FILE, 'utf8')) as Candidate[];
  } else {
    const human = spreadOwners(await humanCandidates(t), 1).slice(0, 60);
    // AI candidates with a few stars first (less throwaway), then the rest.
    const aiAll = spreadOwners(await aiCandidates(t), 1);
    const ai = [...aiAll.filter((c) => c.stars >= 3), ...aiAll.filter((c) => c.stars < 3)].slice(0, 130);
    candidates = [...human, ...ai];
    writeFileSync(CANDIDATES_FILE, JSON.stringify(candidates, null, 1));
  }
  console.log(`candidates: ${String(candidates.filter((c) => c.group === 'human').length)} human, ${String(candidates.filter((c) => c.group === 'ai').length)} ai`);

  const scanModule = await load<ScanModule>('../../src/worker/scan.ts');
  let done = 0;
  for (const c of candidates) {
    const file = scanFile(c.nameWithOwner);
    if (existsSync(file) || existsSync(`${file}.error`)) {
      done++;
      continue;
    }
    const [owner = '', name = ''] = c.nameWithOwner.split('/');
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await scanModule.scanRepo(owner, name, { token: t, fetch, timeoutMs: 30_000 });
      if (r.ok) {
        writeFileSync(file, r.body);
        break;
      }
      if (r.error.code === 'github_rate_limited') {
        const wait = Math.min(3600, (r.error.retryAfterSeconds ?? 600) + 5);
        console.log(`rate limited, waiting ${String(wait)} s`);
        await sleep(wait * 1000);
        continue;
      }
      if (attempt === 2 || r.status < 500) {
        writeFileSync(`${file}.error`, r.error.code);
        break;
      }
      await sleep(5000);
    }
    done++;
    if (done % 10 === 0) console.log(`scanned ${String(done)}/${String(candidates.length)}`);
  }
  console.log('done');
}

const entry = process.argv[1];
if (entry !== undefined && /collect\.ts$/.test(entry)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
