import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  analyze,
  classifyMerge,
  countDeclared,
  percentFloor,
  REPORT_SCHEMA_VERSION,
  SCAN_CAPS,
  SCAN_SCHEMA_VERSION,
  type EvidenceCounts,
  type EvidenceSource,
  type Link,
  type Pattern,
  type PrCoverage,
  type ScanData,
  type Tier,
  type ToolCount,
} from '../../src/engine';
import sampleJson from '../fixtures/sample-scan.json';
import mergeStylesJson from '../fixtures/merge-styles-scan.json';
import truncatedJson from '../fixtures/truncated-scan.json';

// Compile-time check: every hand-written fixture is valid ScanData.
const sample: ScanData = sampleJson;
const mergeStyles: ScanData = mergeStylesJson;
const truncated: ScanData = truncatedJson;

const FIXTURES: Array<[string, ScanData]> = [
  ['sample-scan', sample],
  ['merge-styles-scan', mergeStyles],
  ['truncated-scan', truncated],
];

/** Shape of test/fixtures/expected/*.json (see its "_about"). */
interface ExpectedItem {
  tier: Tier;
  tool: string;
  source: EvidenceSource;
  at: string | number;
  prCommit?: string;
  counts: EvidenceCounts;
  squashTrace: boolean;
}
interface ExpectedHeadline {
  declared: number;
  sampleSize: number;
  total: number | null;
  percentFloor: number | null;
  truncated: boolean;
  span: { oldest: string | null; newest: string | null };
  byTier: { A: number; B: number };
  viaSquashTrace: number;
}
interface Expected {
  mergeStyles: Record<string, string>;
  headline: { commits: ExpectedHeadline; prs: ExpectedHeadline };
  evidence: ExpectedItem[];
  repoEvidence: Array<{ tool: string; path: string }>;
  unverified: ExpectedItem[];
  prCoverage: PrCoverage;
}

const fixtureUrl = (path: string) => new URL(`../fixtures/${path}`, import.meta.url);
const readExpected = (name: string) => JSON.parse(readFileSync(fixtureUrl(`expected/${name}.json`), 'utf8')) as Expected;

const PR_DATA: readonly EvidenceSource[] = ['pr-author', 'pr-description', 'pr-commit'];

function ownCommitCount(scan: ScanData, number: number): number | null {
  return scan.prCommits.find((g) => g.number === number)?.commits.totalCount ?? null;
}

function span(dates: string[]) {
  const sorted = [...dates].sort();
  return { oldest: sorted[0] ?? null, newest: sorted[sorted.length - 1] ?? null };
}

describe.each(FIXTURES)('ScanData contract: %s', (name, scan) => {
  it('has the current schema version', () => {
    expect(scan.schemaVersion).toBe(SCAN_SCHEMA_VERSION);
  });

  it('keeps the key order the Worker splices and splits on', () => {
    // The Worker never parses big pages: it relies on these first keys (see types.ts).
    expect(Object.keys(scan)[0]).toBe('requested');
    for (const c of scan.commits) expect(Object.keys(c)[0]).toBe('sha');
    for (const p of scan.prs) expect(Object.keys(p)[0]).toBe('prId');
    for (const g of scan.prCommits) expect(Object.keys(g)[0]).toBe('number');
  });

  it('is LF-only (stable on Windows), fixture and expected file', () => {
    for (const path of [`${name}.json`, `expected/${name}.json`]) {
      expect(readFileSync(fixtureUrl(path), 'utf8').includes('\r'), path).toBe(false);
    }
  });

  it('respects its own caps and reports which were hit', () => {
    const { caps, hit } = scan.limits;
    expect(caps.githubCalls).toBe(SCAN_CAPS.githubCalls);
    expect(caps.maxBytes).toBe(SCAN_CAPS.maxBytes);
    expect(caps.commitsPerPr).toBe(SCAN_CAPS.commitsPerPr);
    expect(scan.commits.length).toBeLessThanOrEqual(caps.commits);
    expect(scan.prs.length).toBeLessThanOrEqual(caps.prs);
    expect(scan.limits.githubCalls).toBeLessThanOrEqual(caps.githubCalls);
    const capped = scan.prCommits.filter((g) => g.commits.totalCount > g.commits.nodes.length).map((g) => g.number);
    expect(hit.commitsPerPr).toEqual(capped);
    for (const g of scan.prCommits) expect(g.commits.nodes.length).toBeLessThanOrEqual(caps.commitsPerPr);
    if (hit.size) expect(scan.limits.warnings).toContain('size_capped');
    if (scan.prCommits.length < scan.prs.length) expect(scan.limits.warnings).toContain('pr_commits_partial');
  });

  it('carries size stats on every commit only in small repos, and always on the root commit', () => {
    const total = scan.repo.totalCommits;
    const small = total !== null && total <= SCAN_CAPS.smallRepoCommits;
    for (const c of scan.commits) expect(c.additions !== undefined, c.sha).toBe(small);
    const root = scan.rootCommit;
    expect(root).not.toBeNull();
    if (root) {
      expect(root.parents.totalCount).toBe(0);
      expect(typeof root.additions).toBe('number');
      expect(root.changedFiles === null || typeof root.changedFiles === 'number').toBe(true);
    }
  });

  it('requested is a parsed "owner/name", never raw input', () => {
    expect(scan.requested).toMatch(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
  });

  describe('expected report', () => {
    const exp = readExpected(name);
    const shas = new Set(scan.commits.map((c) => c.sha));
    const prs = new Map(scan.prs.map((p) => [p.number, p]));
    const style = (n: number) => {
      const pr = prs.get(n);
      return pr ? classifyMerge(pr, ownCommitCount(scan, n)) : 'missing';
    };

    it('merge styles follow classifyMerge', () => {
      const got = Object.fromEntries(scan.prs.map((p) => [String(p.number), style(p.number)]));
      expect(got).toEqual(exp.mergeStyles);
    });

    it('headline numbers are exactly the distinct counts over tier A/B evidence', () => {
      expect(exp.evidence.every((e) => e.tier === 'A' || e.tier === 'B')).toBe(true);
      const h = exp.headline;
      expect(countDeclared(exp.evidence, 'commit')).toEqual({
        declared: h.commits.declared,
        byTier: h.commits.byTier,
        viaSquashTrace: h.commits.viaSquashTrace,
      });
      expect(countDeclared(exp.evidence, 'pr')).toEqual({
        declared: h.prs.declared,
        byTier: h.prs.byTier,
        viaSquashTrace: h.prs.viaSquashTrace,
      });
    });

    it('headline sample fields come from the scan', () => {
      const { commits, prs: prsH } = exp.headline;
      expect(commits.sampleSize).toBe(scan.commits.length);
      expect(commits.total).toBe(scan.repo.totalCommits);
      expect(commits.truncated).toBe(scan.limits.hit.commits);
      expect(commits.percentFloor).toBe(percentFloor(commits.declared, commits.sampleSize));
      expect(commits.span).toEqual(span(scan.commits.map((c) => c.committedDate)));
      expect(prsH.sampleSize).toBe(scan.prs.length);
      expect(prsH.total).toBe(scan.repo.totalMergedPrs);
      expect(prsH.truncated).toBe(scan.limits.hit.prs);
      expect(prsH.percentFloor).toBe(percentFloor(prsH.declared, prsH.sampleSize));
      expect(prsH.span).toEqual(span(scan.prs.map((p) => p.mergedAt)));
    });

    it('PR coverage marks where SquashTrace credit is possible', () => {
      const oldestCreated = span(scan.prs.map((p) => p.createdAt)).oldest;
      const want: PrCoverage = scan.limits.warnings.includes('prs_unavailable')
        ? { kind: 'none' }
        : scan.limits.hit.prs && oldestCreated !== null
          ? { kind: 'since', createdFrom: oldestCreated }
          : { kind: 'all' };
      expect(exp.prCoverage).toEqual(want);
    });

    it('every evidence item follows the counts and squashTrace rules', () => {
      for (const e of exp.evidence) {
        const label = JSON.stringify(e);
        if (e.counts.commit !== null) expect(shas.has(e.counts.commit), label).toBe(true);
        if (e.counts.pr !== null) expect(prs.has(e.counts.pr), label).toBe(true);
        if (e.source === 'commit') {
          expect(shas.has(String(e.at)), label).toBe(true);
          expect(e.counts.commit, label).toBe(e.at);
          expect(e.squashTrace, label).toBe(false);
        } else if (e.source === 'merge-commit') {
          expect(shas.has(String(e.at)), label).toBe(false);
          expect(e.counts.commit, label).toBeNull();
          expect(e.counts.pr, label).not.toBeNull();
          expect(prs.get(e.counts.pr ?? -1)?.mergeCommit?.sha, label).toBe(e.at);
          expect(e.squashTrace, label).toBe(false);
        } else {
          expect(PR_DATA, label).toContain(e.source);
          expect(e.counts.pr, label).toBe(e.at);
          const s = style(Number(e.at));
          // Credit goes only to a sampled squash commit.
          if (e.counts.commit !== null) {
            expect(s, label).toBe('squash');
            expect(e.counts.commit, label).toBe(prs.get(Number(e.at))?.mergeCommit?.sha);
          }
          if (e.squashTrace) {
            expect(s, label).not.toBe('unknown');
            if (e.source === 'pr-commit') expect(s, label).toBe('squash');
          }
          if (e.source === 'pr-commit') {
            const own = scan.prCommits.find((g) => g.number === e.at)?.commits.nodes.map((n) => n.commit.sha) ?? [];
            expect(own, label).toContain(e.prCommit);
            expect(shas.has(e.prCommit ?? ''), label).toBe(false); // else it must be one 'commit' item
          }
        }
      }
    });

    it('squashTrace is all-or-nothing within one PR (hidden from the branch, or not)', () => {
      const byPr = new Map<number, boolean[]>();
      for (const e of exp.evidence) {
        if (e.counts.pr === null) continue;
        byPr.set(e.counts.pr, [...(byPr.get(e.counts.pr) ?? []), e.squashTrace]);
      }
      for (const [n, flags] of byPr) expect(new Set(flags).size, `PR #${String(n)}`).toBe(1);
    });

    it('tier C items never count', () => {
      for (const e of exp.unverified) {
        expect(e.tier).toBe('C');
        expect(e.counts).toEqual({ commit: null, pr: null });
        expect(e.squashTrace).toBe(false);
      }
    });
  });
});

describe('Report type rules (compile-time)', () => {
  it('patterns need at least one link and tool counts are proof only', () => {
    const link: Link = { label: 'commit', url: 'https://github.com/o/r/commit/abc' };
    const ok: Pattern['links'] = [link];
    // @ts-expect-error: a pattern with no GitHub link is not allowed (no claim without a link)
    const empty: Pattern['links'] = [];
    // @ts-expect-error: tier C agents never appear in the tool breakdown
    const c: ToolCount['tier'] = 'C';
    expect([ok.length, empty.length, c]).toEqual([1, 0, 'C']);
  });
});

describe('scan budget', () => {
  it('worst-case call budget, retries included, stays within the cap', () => {
    const calls =
      1 + 1 + // meta, plus one retry without history.totalCount
      SCAN_CAPS.commits / SCAN_CAPS.pageSize +
      1 + // one stats-bearing history page re-fetched without stats
      SCAN_CAPS.prs / SCAN_CAPS.pageSize +
      Math.ceil(SCAN_CAPS.prs / SCAN_CAPS.prCommitsBatch) +
      1; // root commit stats
    expect(calls).toBeLessThanOrEqual(SCAN_CAPS.githubCalls);
    expect(SCAN_CAPS.githubCalls).toBeLessThan(50); // Cloudflare free-plan subrequest limit
  });

  it('byte budget stays well under the 25 MiB KV value limit', () => {
    expect(SCAN_CAPS.maxBytes).toBeLessThan(25 * 1024 * 1024);
  });

  it('analyze returns a report of the current schema for every fixture', () => {
    for (const [, scan] of FIXTURES) expect(analyze(scan).schemaVersion).toBe(REPORT_SCHEMA_VERSION);
  });
});
