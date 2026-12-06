import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/engine/analyze';
import {
  DECLARED_CHANCE,
  estimate,
  EVIDENCE_WEIGHTS,
  extractFeatures,
  FEATURE_IDS,
  MODEL,
  SHRINK,
  VERDICT_LABEL,
  VERDICT_THRESHOLDS,
  verdictFor,
  withoutSignatures,
  type EstimateModel,
} from '../../src/engine/estimate';
import type { CommitNode, PullRequestNode, ScanData } from '../../src/engine/types';
import sampleScan from '../fixtures/sample-scan.json';

/* ---------- helpers ---------- */

const HUMAN = { name: 'Sam Doe', email: 'sam@example.com', user: { login: 'samdoe' } };

function commit(i: number, message: string, minutesApart = 1): CommitNode {
  const t = Date.UTC(2026, 0, 5, 9, 0) + i * minutesApart * 60_000;
  const iso = new Date(t).toISOString().replace('.000', '');
  return {
    sha: i.toString(16).padStart(40, '0'),
    message,
    authoredDate: iso,
    committedDate: iso,
    author: HUMAN,
    committer: HUMAN,
    parents: { totalCount: 1 },
  };
}

function pr(n: number, body: string): PullRequestNode {
  return {
    prId: `PR_${String(n)}`,
    number: n,
    title: `Change ${String(n)}`,
    body,
    createdAt: '2026-01-05T09:00:00Z',
    mergedAt: '2026-01-05T10:00:00Z',
    headRefName: `feature-${String(n)}`,
    author: { __typename: 'User', login: 'samdoe' },
    mergeCommit: null,
  };
}

/** The sample scan with its history replaced by `commits` (newest first, like GitHub) and `prs`. */
function scanWith(commits: CommitNode[], prs: PullRequestNode[] = []): ScanData {
  const base = structuredClone(sampleScan) as ScanData;
  return {
    ...base,
    rootFiles: [],
    githubDir: [],
    commits: [...commits].reverse(),
    rootCommit: null,
    prs,
    prCommits: [],
    repo: { ...base.repo, totalCommits: commits.length, totalMergedPrs: prs.length },
  };
}

/** A small fixed model, so these tests never change when the real model is re-tuned. */
function testModel(): EstimateModel {
  const features = Object.fromEntries(FEATURE_IDS.map((id) => [id, { mean: 0, std: 1, weight: 0 }])) as EstimateModel['features'];
  features.quickSuccession = { mean: 0.2, std: 0.2, weight: 2 };
  features.bulletBodies = { mean: 0.1, std: 0.2, weight: 1 };
  return { version: 99, intercept: -1, features, accuracy: 0.9, testRepos: 20, trainRepos: 60 };
}

const run = (scan: ScanData, m = testModel()) => estimate({ scan, report: analyze(scan) }, m);
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/* ---------- tests ---------- */

describe('verdict thresholds', () => {
  it('splits the chance at 70% and 40%', () => {
    expect(VERDICT_THRESHOLDS).toEqual({ likelyAi: 0.7, partlyAi: 0.4 });
    expect(verdictFor(0.7)).toBe('likely-ai');
    expect(verdictFor(0.99)).toBe('likely-ai');
    expect(verdictFor(0.6999)).toBe('partly-ai');
    expect(verdictFor(0.4)).toBe('partly-ai');
    expect(verdictFor(0.3999)).toBe('likely-human');
    expect(verdictFor(0)).toBe('likely-human');
  });

  it('has plain labels', () => {
    expect(VERDICT_LABEL).toEqual({
      'likely-ai': 'Likely AI-built',
      'partly-ai': 'Partly AI-built',
      'likely-human': 'Likely human-built',
    });
  });
});

describe('signals', () => {
  it('removes signatures, declarations and trailers before measuring', () => {
    const text = [
      'Add login form',
      '',
      '- Validate email',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      'Co-Authored-By: Claude <noreply@anthropic.com>',
      'Signed-off-by: Sam Doe <sam@example.com>',
    ].join('\n');
    expect(withoutSignatures(text)).toBe('Add login form\n\n- Validate email');
  });

  it('measures timing, message style and PR templates', () => {
    const commits = Array.from({ length: 21 }, (_, i) => commit(i, i % 2 === 0 ? `feat: add part ${String(i)}\n\n- one\n- two` : 'Fix typo'));
    const prs = [pr(1, '## Summary\n- a\n- b\n- c\n\n## Test plan\n- ran it'), pr(2, 'small fix')];
    const f = extractFeatures(scanWith(commits, prs));
    expect(f.commitCount).toBe(21);
    expect(f.prCount).toBe(2);
    expect(f.values.quickSuccession).toBe(1);
    expect(f.values.burstShare).toBe(1);
    expect(f.extra.bursts).toBe(1);
    expect(f.values.bulletBodies).toBeCloseTo(11 / 21, 10);
    expect(f.values.conventional).toBeCloseTo(11 / 21, 10);
    expect(f.values.prTemplate).toBe(0.5);
    expect(f.values.prBullets).toBe(0.5);
    // No size stats and no root commit: not measurable, never guessed.
    expect(f.values.bigCommits).toBeNull();
    expect(f.values.firstCommitSize).toBeNull();
  });

  it('skips bot commits and bot pull requests', () => {
    const bot = { ...commit(50, 'Bump lodash'), author: { name: 'dependabot[bot]', email: null, user: null } };
    const botPr = { ...pr(9, '## Summary\n\n## Test plan'), author: { __typename: 'Bot', login: 'dependabot' } };
    const f = extractFeatures(scanWith([commit(0, 'Start'), commit(1, 'More'), bot], [botPr]));
    expect(f.commitCount).toBe(2);
    expect(f.prCount).toBe(0);
    expect(f.values.prTemplate).toBeNull();
  });
});

describe('estimate', () => {
  it('fixed inputs give fixed outputs', () => {
    const commits = Array.from({ length: 21 }, (_, i) => commit(i, `Update part ${String(i)}`));
    const scan = scanWith(commits);
    const a = run(scan);
    const b = run(structuredClone(scan));
    expect(b).toEqual(a);

    // By hand: quickSuccession = 1 -> z = (1 - 0.2) / 0.2 = 4; bulletBodies = 0 -> z = -0.5.
    // Both are shrunk by n / (n + SHRINK.commits) with n = 21.
    const shrink = 21 / (21 + SHRINK.commits);
    const logit = -1 + 2 * 4 * shrink + 1 * -0.5 * shrink;
    expect(a.chance).toBeCloseTo(sigmoid(logit), 10);
    expect(a.percent).toBe(Math.round(sigmoid(logit) * 100));
    expect(a.basis).toBe('patterns');
    expect(a.verdict).toBe('likely-ai');
    expect(a.model).toEqual({ version: 99, accuracy: 0.9, testRepos: 20 });
  });

  it('calls a slow, plain history likely human-built, with reasons pointing down', () => {
    const commits = Array.from({ length: 30 }, (_, i) => commit(i, `Tweak ${String(i)}`, 60 * 26));
    const e = run(scanWith(commits));
    expect(e.verdict).toBe('likely-human');
    expect(e.reasons[0]?.id).toBe('quickSuccession');
    expect(e.reasons[0]?.direction).toBe('down');
    expect(e.reasons[0]?.text).toBe('Commits are spread out over time');
  });

  it('shows the strongest reasons first, in plain words, marked up or down', () => {
    const commits = Array.from({ length: 21 }, (_, i) => commit(i, `Add part ${String(i)}\n\n- one\n- two`));
    const e = run(scanWith(commits));
    expect(e.reasons.length).toBeGreaterThanOrEqual(1);
    expect(e.reasons.length).toBeLessThanOrEqual(5);
    expect(e.reasons.map((r) => r.id)).toEqual(['quickSuccession', 'bulletBodies']);
    expect(e.reasons[0]?.text).toBe('100% of commits came within 10 minutes of the one before');
    expect(e.reasons[1]?.text).toBe("Commit messages read like an AI agent's: 100% have bullet-point bodies");
    expect(e.reasons.every((r) => r.direction === 'up')).toBe(true);
    const sizes = e.reasons.map((r) => Math.abs(r.effect));
    expect([...sizes].sort((x, y) => y - x)).toEqual(sizes);
  });

  it('declared AI use of 30% or more settles it: Likely AI-built, near-certain', () => {
    const commits = Array.from({ length: 10 }, (_, i) =>
      commit(i, i < 3 ? `Add part ${String(i)}\n\nCo-Authored-By: Claude <noreply@anthropic.com>` : `Tweak ${String(i)}`, 60 * 26),
    );
    const e = run(scanWith(commits));
    expect(e.basis).toBe('declared');
    expect(e.chance).toBe(DECLARED_CHANCE);
    expect(e.percent).toBe(99);
    expect(e.verdict).toBe('likely-ai');
    expect(e.reasons[0]).toMatchObject({ id: 'declared', direction: 'up' });
    expect(e.reasons[0]?.text).toBe("30% of commits carry an AI tool's signature or a declaration");
  });

  it('a little declared use and a config file raise the chance by set amounts', () => {
    const plain = Array.from({ length: 30 }, (_, i) => commit(i, `Tweak ${String(i)}`, 60 * 26));
    const base = run(scanWith(plain));

    const signed = plain.map((c, i) => (i === 0 ? { ...c, message: `${c.message}\n\nCo-Authored-By: Claude <noreply@anthropic.com>` } : c));
    const withConfig = scanWith(signed);
    withConfig.rootFiles = [{ name: 'CLAUDE.md', type: 'blob' }];
    const e = run(withConfig);

    const logit = (p: number) => Math.log(p / (1 - p));
    const added = EVIDENCE_WEIGHTS.declaredAny + EVIDENCE_WEIGHTS.declaredPerShare * (1 / 30) + EVIDENCE_WEIGHTS.configFiles;
    expect(logit(e.chance) - logit(base.chance)).toBeCloseTo(added, 6);
    expect(e.reasons.map((r) => r.id)).toContain('config-files');
    expect(e.reasons.find((r) => r.id === 'config-files')?.text).toBe('CLAUDE.md in the repo (AI tool instructions)');
  });

  it('keeps the shown percent between 1 and 99', () => {
    const m = testModel();
    m.intercept = -50;
    expect(run(scanWith([commit(0, 'Start'), commit(1, 'More', 600)]), m).percent).toBe(1);
    m.intercept = 50;
    expect(run(scanWith([commit(0, 'Start'), commit(1, 'More', 600)]), m).percent).toBe(99);
  });

  it('is part of every report from analyze()', () => {
    const report = analyze(structuredClone(sampleScan));
    expect(['likely-ai', 'partly-ai', 'likely-human']).toContain(report.estimate.verdict);
    expect(report.estimate.reasons.length).toBeLessThanOrEqual(5);
  });
});

describe('the tuned model file', () => {
  it('has a finite mean, spread and weight for every signal', () => {
    for (const id of FEATURE_IDS) {
      const w = MODEL.features[id];
      expect(Number.isFinite(w.mean) && Number.isFinite(w.std) && Number.isFinite(w.weight), id).toBe(true);
      expect(w.std).toBeGreaterThan(0);
    }
    expect(Number.isFinite(MODEL.intercept)).toBe(true);
    if (MODEL.accuracy !== null) expect(MODEL.accuracy).toBeGreaterThanOrEqual(0);
  });
});
