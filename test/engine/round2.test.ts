import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/engine/analyze';
import { detectConfigFiles } from '../../src/engine/config-files';
import { isHousekeeping } from '../../src/engine/housekeeping';
import { LEADS_MAX, whereToLook, type LeadCommit } from '../../src/engine/leads';
import { buildRecord } from '../../src/engine/record';
import { decodeTextModel } from '../../src/engine/text-model';
import { buildTimeline, CHANGE_POINT, changePoint } from '../../src/engine/timeline';
import type { ScanData } from '../../src/engine/types';
import shipped from '../../src/engine/text-model.json';
import sampleScan from '../fixtures/sample-scan.json';

const scan = (): ScanData => structuredClone(sampleScan);
const textModel = decodeTextModel(shipped);

describe('housekeeping commits', () => {
  it('spots dependency bumps, lockfile and generated-file updates by their subject line', () => {
    for (const m of [
      'chore(deps): bump vite from 5.0.0 to 5.1.0',
      'Bump lodash from 4.17.20 to 4.17.21',
      'Update dependencies',
      'Regenerate package-lock.json',
      'npm install',
      'Merge upstream into main',
    ]) {
      expect(isHousekeeping(m), m).toBe(true);
    }
    for (const m of ['Add login form', 'Fix crash when the list is empty', 'Refactor the dependency graph walker\n\nUpdate dependencies later']) {
      expect(isHousekeeping(m), m).toBe(false);
    }
  });
});

describe('hidden AI tool traces', () => {
  it('links the add and delete commits of a config file that is gone, and the .gitignore that hides one', () => {
    const s = scan();
    s.configHistory = [{ path: '.cursorrules', sha: 'a'.repeat(40), date: '2025-03-01T00:00:00Z', removed: { sha: 'b'.repeat(40), date: '2025-06-01T00:00:00Z' } }];
    s.gitignoreAi = ['.claude/', 'CLAUDE.local.md'];
    const ev = detectConfigFiles(s);
    const gone = ev.filter((e) => e.kind === 'config-removed');
    expect(gone.map((e) => e.snippet)).toEqual(['.cursorrules added on 2025-03-01', '.cursorrules deleted on 2025-06-01']);
    expect(gone.map((e) => e.url)).toEqual([
      `https://github.com/example-org/widget/commit/${'a'.repeat(40)}`,
      `https://github.com/example-org/widget/commit/${'b'.repeat(40)}`,
    ]);
    const ignored = ev.find((e) => e.kind === 'config-ignored');
    expect(ignored?.url).toMatch(/^https:\/\/github\.com\/example-org\/widget\/blob\/.+\/\.gitignore$/);
    expect(ignored?.snippet).toBe('.claude/, CLAUDE.local.md');
  });
});

describe('where to look', () => {
  it('lists at most 5 unsigned commits and PRs, each linked, with a one-line reason', () => {
    const s = scan();
    const report = analyze(s, { textModel });
    const leads = whereToLook(s, report.evidence, textModel);
    const signed = new Set(report.evidence.map((e) => e.counts.commit));
    expect(leads.commits.length).toBeLessThanOrEqual(LEADS_MAX);
    expect(leads.prs.length).toBeLessThanOrEqual(LEADS_MAX);
    for (const l of [...leads.commits, ...leads.prs]) {
      expect(l.url).toMatch(/^https:\/\/github\.com\/example-org\/widget\/(commit|pull)\//);
      expect(l.why.length).toBeGreaterThan(0);
      if (l.kind === 'commit') expect(signed.has(l.id)).toBe(false);
    }
  });

  it('has nothing to say without the text model', () => {
    expect(whereToLook(scan(), [], null)).toEqual({ commits: [], prs: [] });
  });
});

describe('timeline', () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString();
  const scored = (scores: number[]): LeadCommit[] => scores.map((score, i) => ({ sha: i.toString(16).padStart(40, '0'), date: day(i), score, message: 'x' }));

  it('finds the point where messages start reading AI-like, and none in a flat history', () => {
    const n = CHANGE_POINT.minSide;
    const cp = changePoint(scored([...Array<number>(n + 5).fill(0.2), ...Array<number>(n + 5).fill(0.8)]));
    expect(cp?.date).toBe(day(n + 5));
    expect(cp?.before).toBeCloseTo(0.2, 6);
    expect(cp?.after).toBeCloseTo(0.8, 6);
    expect(changePoint(scored(Array<number>(60).fill(0.5)))).toBeNull();
    expect(changePoint(scored([0.1, 0.9]))).toBeNull();
  });

  it('puts config added/deleted, proof and the change point on the timeline, each linked to GitHub', () => {
    const s = scan();
    s.configHistory = [{ path: 'AGENTS.md', sha: 'a'.repeat(40), date: '2025-03-01T00:00:00Z', removed: { sha: 'b'.repeat(40), date: '2025-06-01T00:00:00Z' } }];
    const report = analyze(s);
    const cp = { date: '2026-01-10T00:00:00Z', sha: 'c'.repeat(40), before: 0.2, after: 0.7 };
    const marks = buildTimeline(s, report.evidence, { commits: [], prs: [] }, cp);
    const kinds = new Set(marks.map((m) => m.kind));
    for (const k of ['proof', 'config-added', 'config-removed', 'change-point'] as const) expect(kinds.has(k), k).toBe(true);
    for (const m of marks) expect(m.url).toMatch(/^https:\/\/github\.com\//);
  });
});

describe('anonymous scan record', () => {
  it('holds counts and signals, never messages, names or emails', () => {
    const report = analyze(scan());
    const record = buildRecord(report, 'standard');
    expect(record).not.toBeNull();
    expect(record?.repo).toBe('example-org/widget');
    expect(record?.estimate.likelihood).toBe(report.estimate.percent);
    const json = JSON.stringify(record);
    for (const c of scan().commits) {
      if (!c) continue;
      expect(json).not.toContain(c.message.split('\n')[0]);
      if (c.author?.email) expect(json).not.toContain(c.author?.email);
      if (c.author?.name) expect(json).not.toContain(`"${c.author?.name}"`);
    }
  });

  it('is not built without a HEAD sha', () => {
    const report = analyze(scan());
    expect(buildRecord({ ...report, source: { ...report.source, headSha: null } }, 'standard')).toBeNull();
  });
});
