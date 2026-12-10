import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/worker/env';
import { MemoryLimiter } from '../../src/worker/ratelimit';
import { handleFeedback, handleRecord } from '../../src/worker/records-route';
import { noteNewScan, parseFeedbackBody, parseRecordBody, RECORDS_LIMITS, resetRecordsState, storeFeedback, storeSummary } from '../../src/worker/records';
import { gitignoreAiLines } from '../../src/worker/scan';

const HEAD = 'a'.repeat(40);
const NOW = Date.UTC(2026, 11, 10, 15, 30);

/** A stand-in for D1 that keeps each statement and its values, and answers with `changes` and `sizeAfter`. */
function fakeD1(changes = 1, sizeAfter = 1_000_000) {
  const runs: { sql: string; values: unknown[] }[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => ({
        run: async () => {
          runs.push({ sql, values });
          return { meta: { changes, size_after: sizeAfter } };
        },
      }),
    }),
  };
  return { db: db as unknown as D1Database, runs };
}

const env = (db?: D1Database) => ({ RECORDS: db }) as unknown as Env;
const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'cf-connecting-ip': '203.0.113.9' } });

afterEach(() => {
  resetRecordsState();
  vi.restoreAllMocks();
});

describe('anonymous records', () => {
  it('accepts only a public repo name, a full sha and an object summary', () => {
    expect(parseRecordBody(JSON.stringify({ repo: 'Example-Org/Widget', head: HEAD, summary: { v: 1 } }))).toEqual({
      repo: 'example-org/widget',
      head: HEAD,
      summary: { v: 1 },
    });
    expect(parseRecordBody('not json')).toBeNull();
    expect(parseRecordBody(JSON.stringify({ repo: 'a/b', head: 'abc', summary: {} }))).toBeNull();
    expect(parseRecordBody(JSON.stringify({ repo: 'a/b', head: HEAD, summary: [] }))).toBeNull();
    expect(parseRecordBody(JSON.stringify({ repo: 'a/b', head: HEAD, summary: { x: 'y'.repeat(RECORDS_LIMITS.maxSummaryBytes) } }))).toBeNull();
    expect(parseFeedbackBody(JSON.stringify({ repo: 'a/b', head: HEAD, answer: 'maybe' }))).toBeNull();
    expect(parseFeedbackBody(JSON.stringify({ repo: 'a/b', head: HEAD, answer: 'less-ai', maintainer: true, likelihood: 72.4 }))).toEqual({
      repo: 'a/b',
      head: HEAD,
      answer: 'less-ai',
      maintainer: true,
      likelihood: 72,
    });
  });

  it('stores nothing about the visitor: only the repo, the sha and the day', async () => {
    const { db, runs } = fakeD1();
    const waits: Promise<unknown>[] = [];
    noteNewScan(env(db), { waitUntil: (p) => void waits.push(p) }, 'Example-Org/Widget', HEAD, NOW);
    await Promise.all(waits);
    expect(runs).toEqual([{ sql: expect.stringContaining('INSERT OR IGNORE INTO scan_records') as unknown, values: ['example-org/widget', HEAD, '2026-12-10'] }]);

    const res = await handleFeedback(post('/api/feedback', { repo: 'example-org/widget', head: HEAD, answer: 'right' }), env(db), NOW, new MemoryLimiter(5, 60_000));
    expect(res.status).toBe(204);
    const values = runs[1]?.values ?? [];
    expect(values).toEqual(['example-org/widget', HEAD, 'right', 0, null, '2026-12-10']);
    expect(JSON.stringify(runs)).not.toContain('203.0.113.9');
  });

  it('takes a summary or an answer only for a scan this server made (first write wins)', async () => {
    const { db, runs } = fakeD1();
    await storeSummary(env(db), { repo: 'a/b', head: HEAD, summary: { depth: 'deep' } }, NOW);
    expect(runs[0]?.sql).toContain('WHERE repo = ?4 AND head_sha = ?5 AND summary IS NULL');
    await storeFeedback(env(db), { repo: 'a/b', head: HEAD, answer: 'more-ai', maintainer: false, likelihood: 40 }, NOW);
    expect(runs[1]?.sql).toContain('WHERE EXISTS (SELECT 1 FROM scan_records WHERE repo = ?1 AND head_sha = ?2)');
    const none = fakeD1(0);
    expect(await storeSummary(env(none.db), { repo: 'a/b', head: HEAD, summary: {} }, NOW)).toBe('ignored');
  });

  it('without the database, or once it nears its size limit, stores nothing and never fails', async () => {
    expect(await storeSummary(env(), { repo: 'a/b', head: HEAD, summary: {} }, NOW)).toBe('unavailable');
    const res = await handleRecord(post('/api/record', { repo: 'a/b', head: HEAD, summary: {} }), env(), NOW, new MemoryLimiter(5, 60_000));
    expect(res.status).toBe(204);
    expect((await handleRecord(post('/api/record', { nope: 1 }), env(), NOW, new MemoryLimiter(5, 60_000))).status).toBe(400);

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const big = fakeD1(1, RECORDS_LIMITS.maxBytes + 1);
    expect(await storeSummary(env(big.db), { repo: 'a/b', head: HEAD, summary: {} }, NOW)).toBe('stored');
    expect(await storeSummary(env(big.db), { repo: 'a/b', head: HEAD, summary: {} }, NOW)).toBe('unavailable');
    expect(big.runs).toHaveLength(1);
  });
});

describe('.gitignore lines that hide AI tool files', () => {
  it('keeps only lines naming AI tool files, skipping comments and negations, at most 20', () => {
    const text = ['node_modules/', '# CLAUDE.md', '.claude/', '!AGENTS.md', 'CLAUDE.md', '.cursor/', 'dist'].join('\n');
    expect(gitignoreAiLines(text)).toEqual(['.claude/', 'CLAUDE.md', '.cursor/']);
    expect(gitignoreAiLines(null)).toEqual([]);
    expect(gitignoreAiLines(Array.from({ length: 50 }, () => '.claude/').join('\n'))).toHaveLength(20);
  });
});
