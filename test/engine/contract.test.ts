import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyze, SCAN_CAPS, SCAN_SCHEMA_VERSION, type ScanData } from '../../src/engine';
import sampleJson from '../fixtures/sample-scan.json';

// Compile-time check: the hand-written fixture is valid ScanData.
const sample: ScanData = sampleJson;

describe('ScanData contract', () => {
  it('sample fixture has the current schema version', () => {
    expect(sample.schemaVersion).toBe(SCAN_SCHEMA_VERSION);
  });

  it('keeps the key order the Worker splices and splits on', () => {
    // The Worker never parses big pages: it relies on these first keys (see types.ts).
    expect(Object.keys(sample)[0]).toBe('requested');
    for (const c of sample.commits) expect(Object.keys(c)[0]).toBe('sha');
    for (const p of sample.prs) expect(Object.keys(p)[0]).toBe('prId');
    for (const g of sample.prCommits) expect(Object.keys(g)[0]).toBe('number');
  });

  it('fixture is LF-only (stable on Windows)', () => {
    const raw = readFileSync(new URL('../fixtures/sample-scan.json', import.meta.url), 'utf8');
    expect(raw.includes('\r')).toBe(false);
  });

  it('call budget for the worst case stays within the cap', () => {
    const calls =
      1 + // meta
      SCAN_CAPS.commits / SCAN_CAPS.pageSize +
      SCAN_CAPS.prs / SCAN_CAPS.pageSize +
      Math.ceil(SCAN_CAPS.prs / SCAN_CAPS.prCommitsBatch) +
      1; // root commit stats
    expect(calls).toBeLessThanOrEqual(SCAN_CAPS.githubCalls);
    expect(SCAN_CAPS.githubCalls).toBeLessThan(50); // Cloudflare free-plan subrequest limit
  });

  it('analyze is a stub until the engine lane lands', () => {
    expect(() => analyze(sample)).toThrow('not implemented');
  });
});
