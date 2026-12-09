import { describe, expect, it } from 'vitest';
import { shareEstimate } from '../../src/engine/change';
import { codeStyleValues, diffMetrics, isCodePath, pickCodeSamples, splitDiffs } from '../../src/engine/code-style';
import { depthLine, depthStoppedLine, isScanDepth, mergePart, partReadsPrs } from '../../src/engine/depth';
import { detectPrDescription } from '../../src/engine/detectors';
import { strongDeclaredShare } from '../../src/engine/estimate';
import type { CodeSample, ScanData, ScanPart } from '../../src/engine/types';
import { CODE_DIFF_MARK } from '../../src/engine/types';
import sampleJson from '../fixtures/sample-scan.json';

const kinds = (body: string) => detectPrDescription(body).map((h) => `${h.tier}:${h.kind}`);

describe('AI disclosures (tier B, how much is not said)', () => {
  it('a ticked "AI tools were used" box is a disclosure, not a full declaration', () => {
    expect(kinds('- [x] If AI tools were used, I have disclosed which ones.\n\nUsed Copilot for autocomplete.')).toEqual(['B:disclosure']);
  });

  it('Assisted-by and "AI-assisted: yes" are disclosures', () => {
    expect(kinds('Fix the parser.\n\nAssisted-by: Codex')).toEqual(['B:disclosure']);
    expect(kinds('AI-assisted: yes')).toEqual(['B:disclosure']);
  });

  it('becomes a full declaration when the text says the AI wrote the code', () => {
    expect(kinds('- [x] AI tools were used\n\nClaude Code was used to write the patch.')).toEqual(['B:declaration']);
    expect(kinds('Assisted-by: Codex\n\nCodex wrote the fix and I reviewed it.')).toEqual(['B:declaration']);
  });

  it('a "did not write the code" line stays a disclosure', () => {
    expect(kinds('- [x] AI tools were used\n\nCopilot autocomplete only; it did not write the code.')).toEqual(['B:disclosure']);
  });

  it('unticked, negated and policy boxes are not disclosures', () => {
    expect(kinds('- [ ] AI tools were used')).toEqual([]);
    expect(kinds('- [x] No AI tools were used')).toEqual([]);
    expect(kinds('- [x] I have followed the AI contribution policy, including any code generated with AI assistance.')).toEqual([]);
  });

  it('disclosures count as declared AI use but not toward the 30% rule', () => {
    // 5 of 10 PRs carry AI evidence: all 5 are disclosures, and only 1 also has a full declaration.
    const item = (n: number, kind: string) => ({ tier: 'B', kind, counts: { commit: null, pr: `pr:${String(n)}` } });
    const evidence = [1, 2, 3, 4, 5].map((n) => item(n, 'disclosure')).concat([item(1, 'declaration')]);
    const headline = { commits: { declared: 0, sampleSize: 10 }, prs: { declared: 5, sampleSize: 10 } };
    const report = { evidence, headline } as unknown as Parameters<typeof strongDeclaredShare>[0];
    expect(strongDeclaredShare(report)).toBeCloseTo(0.1, 5);
  });
});

describe('code check measurements', () => {
  const diff = [
    'diff --git a/src/app.ts b/src/app.ts',
    '+++ b/src/app.ts',
    '+// load the settings from disk',
    '+export function loadSettings(path: string) {',
    '+  try {',
    '+    if (path.length === 0) return null;',
    '+    return readSettingsFile(path);',
    '+  } catch (e) {',
    '+    return null;',
    '+  }',
    '+}',
    'diff --git a/package-lock.json b/package-lock.json',
    '+++ b/package-lock.json',
    '+    "lodash": "4.17.21",',
  ].join('\n');

  it('skips tests, lockfiles, generated and vendored files', () => {
    expect(isCodePath('src/app.ts')).toBe(true);
    expect(isCodePath('package-lock.json')).toBe(false);
    expect(isCodePath('src/app.test.ts')).toBe(false);
    expect(isCodePath('vendor/lib/x.js')).toBe(false);
    expect(isCodePath('dist/app.min.js')).toBe(false);
  });

  it('measures added code lines only, and nothing under 5 lines', () => {
    const m = diffMetrics(diff);
    expect(m).not.toBeNull();
    expect(m?.lines).toBe(9);
    expect(m?.commentRatio).toBeCloseTo(1 / 9, 5);
    expect(diffMetrics('diff --git a/a.ts b/a.ts\n+++ b/a.ts\n+x = 1')).toBeNull();
  });

  it('splits a joined response by its markers', () => {
    const a = 'a'.repeat(40);
    const b = 'b'.repeat(40);
    const text = `${CODE_DIFF_MARK} ${a}\none\n${CODE_DIFF_MARK} ${b}\ntwo\n${CODE_DIFF_MARK} not-a-sha\nthree\n`;
    const parts = splitDiffs(text);
    expect([...parts.keys()]).toEqual([a, b]);
    expect(parts.get(b)?.trim()).toBe('two');
  });

  it('picks evenly spaced samples by date', () => {
    const commits = Array.from({ length: 100 }, (_, i) => ({ sha: `s${String(i)}`, date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString() }));
    const picked = pickCodeSamples(commits, 12);
    expect(picked).toHaveLength(12);
    expect(new Set(picked.map((c) => c.sha)).size).toBe(12);
  });

  it('compares recent code with the repo’s own older code, and says nothing with too few samples', () => {
    const sample = (i: number, lineLength: number): CodeSample => ({
      sha: `s${String(i)}`,
      date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString(),
      lines: 100,
      commentRatio: 0.1,
      lineLength,
      conditionals: 0.1,
      broadCatch: 0,
      identLength: 8,
    });
    const samples = [0, 1, 2, 3, 4, 5].map((i) => sample(i, i < 3 ? 30 : 60));
    expect(codeStyleValues(samples).codeLineLength).toBeCloseTo(Math.log2(61 / 31), 5); // (60 + 1) / (30 + 1)
    expect(codeStyleValues(samples.slice(0, 4)).codeLineLength).toBeNull();
    expect(codeStyleValues(null).codeLineLength).toBeNull();
  });
});

describe('deeper scans', () => {
  const scan = sampleJson as unknown as ScanData;

  it('knows the depths and which parts read pull requests', () => {
    expect(isScanDepth('deep')).toBe(true);
    expect(isScanDepth('huge')).toBe(false);
    expect(partReadsPrs('deep', 1)).toBe(true);
    expect(partReadsPrs('deep', 3)).toBe(false);
    expect(partReadsPrs('max', 4)).toBe(true);
  });

  it('merges a part, drops duplicates and records the new totals', () => {
    const old = { ...scan.commits[0]!, sha: 'f000000000000000000000000000000000000001' };
    const part: ScanPart = {
      part: 1,
      commits: [scan.commits[0]!, old],
      prs: [],
      prCommits: [],
      commitsMore: false,
      prsCursor: null,
      calls: 3,
      points: null,
      remaining: null,
    };
    const merged = mergePart(scan, part);
    expect(merged.commits).toHaveLength(scan.commits.length + 1);
    expect(merged.limits.caps.commits).toBe(scan.commits.length + 1);
    expect(merged.limits.githubCalls).toBe(scan.limits.githubCalls + 3);
    expect(merged.limits.hit.commits).toBe(false);
  });

  it('states the depth used, and why a deeper scan stopped', () => {
    const source = { limits: { caps: { commits: 2000, prs: 600 } } };
    expect(depthLine({ source })).toBeNull();
    expect(depthLine({ source: { ...source, depth: { name: 'deep', partsWanted: 4, partsDone: 4, stopped: null, points: 24 } } })).toBe(
      'Deep scan: 2,000 commits, 600 pull requests.',
    );
    expect(depthStoppedLine({ name: 'deep', partsWanted: 4, partsDone: 1, stopped: 'token_low', points: null })).toMatch(/standard scan/);
    expect(depthStoppedLine({ name: 'deep', partsWanted: 4, partsDone: 4, stopped: null, points: null })).toBeNull();
  });
});

describe('AI share estimate', () => {
  const rates = { commit: { tpr: 0.8, fpr: 0.2 }, pr: { tpr: 0.8, fpr: 0.2 } };
  const thresholds = { commit: 0.6, pr: 0.6 };

  it('corrects the flagged share for the model’s known error rates', () => {
    // Half flagged: (0.5 - 0.2) / (0.8 - 0.2) = 0.5.
    const commits = Array.from({ length: 40 }, (_, i) => ({ score: i % 2 === 0 ? 0.9 : 0.1, lines: 10 }));
    const s = shareEstimate(commits, [], thresholds, rates, 1);
    expect(s?.value).toBeCloseTo(0.5, 5);
    expect(s!.low).toBeLessThanOrEqual(s!.value);
    expect(s!.high).toBeGreaterThanOrEqual(s!.value);
  });

  it('is the same every time for the same repo, and null without commits', () => {
    const commits = Array.from({ length: 30 }, (_, i) => ({ score: (i * 37) % 100 / 100, lines: i * 50 }));
    expect(shareEstimate(commits, [], thresholds, rates, 7)).toEqual(shareEstimate(commits, [], thresholds, rates, 7));
    expect(shareEstimate([], [], thresholds, rates, 7)).toBeNull();
  });
});
