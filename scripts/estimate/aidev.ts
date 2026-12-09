/**
 * `npx tsx scripts/estimate/aidev.ts`: a sample of the AIDev dataset (agent-authored pull requests,
 * hao-li/AIDev on Hugging Face, CC BY 4.0) for the text model.
 *
 * Read page by page through the Hugging Face rows API (100 rows a call), so nothing big is
 * downloaded and nothing big sits in memory: every page goes straight to its own small file in
 * .cache/estimate/aidev/ (gitignored) and is skipped on the next run (resumable).
 *
 *   prs-<agent>-<offset>.jsonl      PR title + body (agent PRs: text positives)
 *   commits-<agent>-<offset>.jsonl  the commits of those PRs (when the API's filter allows it)
 *
 * Texts are cut to MAX_CHARS and stored raw; masking happens at training time
 * (src/engine/text-model.ts), so a masking change needs no new download.
 * Stops if the folder would pass DISK_CAP_BYTES (far below the 5 GB limit).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE_DIR } from './collect';

export const AIDEV_DIR = join(CACHE_DIR, 'aidev');
const API = 'https://datasets-server.huggingface.co';
const DATASET = 'hao-li/AIDev';
/** Agents as AIDev names them -> our tool names. */
export const AIDEV_AGENTS: Readonly<Record<string, string>> = {
  OpenAI_Codex: 'Codex',
  Devin: 'Devin',
  Copilot: 'Copilot',
  Cursor: 'Cursor',
  Claude_Code: 'Claude',
};
/** Pages (100 PRs each) per agent, spread evenly over that agent's rows. */
const PAGES_PER_AGENT = 30;
const MAX_CHARS = 6000;
const DISK_CAP_BYTES = 400 * 1024 * 1024;

export interface AidevPr {
  id: number;
  agent: string;
  tool: string;
  owner: string;
  repo: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface AidevCommit {
  sha: string;
  prId: number;
  tool: string;
  owner: string;
  message: string;
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function getJson(path: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  const url = `${API}/${path}?${new URLSearchParams({ dataset: DATASET, split: 'train', ...params }).toString()}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { 'user-agent': 'provably-estimate-tuning' } });
      const json = (await res.json()) as Record<string, unknown>;
      if (res.ok && !json.error) return json;
      console.log(`  retry ${String(attempt + 1)}: ${JSON.stringify(json.error ?? res.status).slice(0, 120)}`);
    } catch (e) {
      console.log(`  retry ${String(attempt + 1)}: ${e instanceof Error ? e.message : 'failed'}`);
    }
    await sleep(10_000 * (attempt + 1));
  }
  return null;
}

function folderBytes(): number {
  return readdirSync(AIDEV_DIR).reduce((s, f) => s + statSync(join(AIDEV_DIR, f)).size, 0);
}

const cut = (s: unknown) => (typeof s === 'string' ? s.slice(0, MAX_CHARS) : '');

function ownerRepo(repoUrl: unknown): { owner: string; repo: string } {
  const m = /repos\/([^/]+)\/([^/]+)/.exec(typeof repoUrl === 'string' ? repoUrl : '');
  return { owner: (m?.[1] ?? '').toLowerCase(), repo: `${m?.[1] ?? ''}/${m?.[2] ?? ''}` };
}

async function main(): Promise<void> {
  mkdirSync(AIDEV_DIR, { recursive: true });
  for (const [agent, tool] of Object.entries(AIDEV_AGENTS)) {
    const first = await getJson('filter', { config: 'pull_request', where: `"agent"='${agent}'`, offset: '0', length: '1' });
    const total = typeof first?.num_rows_total === 'number' ? first.num_rows_total : 0;
    console.log(`${agent}: ${String(total)} PRs`);
    if (total === 0) continue;
    const pages = Math.min(PAGES_PER_AGENT, Math.floor(total / 100));
    for (let k = 0; k < pages; k++) {
      if (folderBytes() > DISK_CAP_BYTES) {
        console.log('disk cap reached, stopping');
        return;
      }
      const offset = Math.floor((k * (total - 100)) / Math.max(1, pages - 1));
      const prFile = join(AIDEV_DIR, `prs-${agent}-${String(offset)}.jsonl`);
      const commitFile = join(AIDEV_DIR, `commits-${agent}-${String(offset)}.jsonl`);
      let prs: AidevPr[] = [];
      if (!existsSync(prFile)) {
        const page = await getJson('filter', { config: 'pull_request', where: `"agent"='${agent}'`, offset: String(offset), length: '100' });
        if (!page) continue;
        const rows = (page.rows as Array<{ row: Record<string, unknown> }> | undefined) ?? [];
        prs = rows.map(({ row }) => ({
          id: Number(row.id),
          agent,
          tool,
          ...ownerRepo(row.repo_url),
          title: cut(row.title),
          body: cut(row.body),
          createdAt: typeof row.created_at === 'string' ? row.created_at : '',
        }));
        writeFileSync(prFile, prs.map((p) => JSON.stringify(p)).join('\n') + '\n');
      }
      if (!existsSync(commitFile)) {
        if (prs.length === 0) {
          // Resuming: the PR page is on disk already; read just its ids and owners.
          const { readFileSync } = await import('node:fs');
          prs = readFileSync(prFile, 'utf8')
            .split('\n')
            .filter((l) => l.trim() !== '')
            .map((l) => JSON.parse(l) as AidevPr);
        }
        const ownerOf = new Map(prs.map((p) => [p.id, p.owner]));
        const where = prs.map((p) => `"pr_id"=${String(p.id)}`).join(' OR ');
        const page = await getJson('filter', { config: 'pr_commits', where, offset: '0', length: '100' });
        // A failed page writes nothing, so the next run tries it again.
        const rows = page ? ((page.rows as Array<{ row: Record<string, unknown> }> | undefined) ?? []) : null;
        if (rows) writeFileSync(commitFile, '');
        for (const { row } of rows ?? []) {
          const c: AidevCommit = {
            sha: typeof row.sha === 'string' ? row.sha : '',
            prId: Number(row.pr_id),
            tool,
            owner: ownerOf.get(Number(row.pr_id)) ?? '',
            message: cut(row.message),
          };
          appendFileSync(commitFile, `${JSON.stringify(c)}\n`);
        }
      }
      console.log(`  ${agent} page ${String(k + 1)}/${String(pages)}`);
      await sleep(1500);
    }
  }
  console.log('done');
}

const entry = process.argv[1];
if (entry !== undefined && /aidev\.ts$/.test(entry)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'failed');
    process.exit(1);
  });
}
