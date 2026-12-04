import { describe, expect, it } from 'vitest';
import { countDeclared, isGitHubUrl, percentFloor, REPORT_SCHEMA_VERSION } from '../../src/engine';
import { sampleReport } from './helpers';

/** Keeps the hand-made web fixture honest, since its type is asserted, not inferred. */
describe('test/fixtures/web/report-sample.json', () => {
  const r = sampleReport();

  it('has the current schema version', () => {
    expect(r.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
  });

  it('links every item and pattern to GitHub, with unique ids', () => {
    const all = [...r.evidence, ...r.repoEvidence, ...r.unverified];
    for (const e of all) {
      expect(isGitHubUrl(e.url)).toBe(true);
      expect(e.id).toMatch(/^[A-Za-z0-9-]+$/);
    }
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    for (const p of r.patterns) {
      expect(p.links.length).toBeGreaterThan(0);
      for (const l of p.links) expect(isGitHubUrl(l.url)).toBe(true);
    }
  });

  it('keeps tiers in their lists', () => {
    expect(r.evidence.every((e) => e.tier === 'A' || e.tier === 'B')).toBe(true);
    expect(r.unverified.every((e) => e.tier === 'C' && e.counts.commit === null && e.counts.pr === null)).toBe(true);
    expect(r.repoEvidence.every((e) => e.source === 'repo-file' && e.counts.commit === null)).toBe(true);
  });

  it('has headlines that match its evidence', () => {
    for (const key of ['commit', 'pr'] as const) {
      const h = key === 'commit' ? r.headline.commits : r.headline.prs;
      expect(countDeclared(r.evidence, key)).toEqual({
        declared: h.declared,
        byTier: h.byTier,
        viaSquashTrace: h.viaSquashTrace,
      });
      expect(percentFloor(h.declared, h.sampleSize)).toBe(h.percentFloor);
    }
  });

  it('bases every question on something in the report', () => {
    const ids = new Set([...r.evidence, ...r.unverified].map((e) => e.id));
    const patternIds = new Set(r.patterns.map((p) => p.id));
    for (const q of r.questions) {
      expect(q.basis.evidenceIds.length + q.basis.patternIds.length).toBeGreaterThan(0);
      for (const id of q.basis.evidenceIds) expect(ids.has(id)).toBe(true);
      for (const id of q.basis.patternIds) expect(patternIds.has(id)).toBe(true);
    }
  });
});
