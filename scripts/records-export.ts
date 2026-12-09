/**
 * `npx tsx scripts/records-export.ts`: download the anonymous scan summaries and "Is this right?"
 * answers from Cloudflare D1 (database provably-records, see src/worker/records.ts) for training.
 *
 * Needs `npx wrangler login` on this machine (the owner's). Reads page by page (500 rows a time,
 * by rowid), so nothing big is held in memory, and writes JSON lines:
 *   .cache/records/records.jsonl   one line per (repo, HEAD) that has a summary
 *   .cache/records/feedback.jsonl  one line per answer, joined to its record's likelihood
 * Dedupe: a (repo, HEAD) is written once (the database already keys on it); the same repo at
 * several HEADs is kept (each is a different snapshot), with `latest: true` on its newest one.
 * Feedback: one answer per (repo, HEAD, answer, maintainer, day) is kept, so a double click
 * does not count twice.
 * Resumable: re-running starts over and rewrites both files (reads cost D1 row reads: 5M/day free).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const DB = process.env.RECORDS_DB ?? 'provably-records';
const OUT = join('.cache', 'records');
const PAGE = 500;

interface D1Json {
  results?: Array<Record<string, unknown>>;
}

function query(sql: string): Array<Record<string, unknown>> {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', DB, '--remote', '--json', '--command', sql], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  const parsed = JSON.parse(out) as D1Json[] | D1Json;
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  return first?.results ?? [];
}

function main(): void {
  mkdirSync(OUT, { recursive: true });
  const recordsFile = join(OUT, 'records.jsonl');
  const feedbackFile = join(OUT, 'feedback.jsonl');
  writeFileSync(recordsFile, '');
  writeFileSync(feedbackFile, '');

  // Newest HEAD per repo, to mark `latest`.
  const newest = new Map<string, string>();
  for (const r of query('SELECT repo, MAX(scanned_at) AS d FROM scan_records WHERE summary IS NOT NULL GROUP BY repo')) {
    newest.set(String(r.repo), String(r.d));
  }

  let last = 0;
  let records = 0;
  for (;;) {
    const rows = query(`SELECT rowid AS id, repo, head_sha, scanned_at, depth, summary FROM scan_records WHERE summary IS NOT NULL AND rowid > ${String(last)} ORDER BY rowid LIMIT ${String(PAGE)}`);
    if (rows.length === 0) break;
    for (const r of rows) {
      last = Number(r.id);
      let summary: unknown = null;
      try {
        summary = JSON.parse(String(r.summary));
      } catch {
        continue;
      }
      const repo = String(r.repo);
      appendFileSync(recordsFile, `${JSON.stringify({ repo, head: r.head_sha, scannedAt: r.scanned_at, depth: r.depth, latest: newest.get(repo) === r.scanned_at, summary })}\n`);
      records++;
    }
    console.log(`records: ${String(records)}`);
  }

  const seen = new Set<string>();
  let answers = 0;
  last = 0;
  for (;;) {
    const rows = query(`SELECT id, repo, head_sha, answer, maintainer, likelihood, created_at FROM feedback WHERE id > ${String(last)} ORDER BY id LIMIT ${String(PAGE)}`);
    if (rows.length === 0) break;
    for (const r of rows) {
      last = Number(r.id);
      const key = `${String(r.repo)}|${String(r.head_sha)}|${String(r.answer)}|${String(r.maintainer)}|${String(r.created_at)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      appendFileSync(feedbackFile, `${JSON.stringify({ repo: r.repo, head: r.head_sha, answer: r.answer, maintainer: r.maintainer === 1, likelihood: r.likelihood, day: r.created_at })}\n`);
      answers++;
    }
  }
  console.log(`wrote ${String(records)} records to ${recordsFile} and ${String(answers)} answers to ${feedbackFile}`);
}

main();
