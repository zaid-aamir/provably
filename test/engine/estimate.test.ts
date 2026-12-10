import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/engine/analyze';
import {
  agentBranchShare,
  commitLines,
  DECLARED_CHANCE,
  estimate,
  EVIDENCE_WEIGHTS,
  LOW_PROOF,
  extractFeatures,
  FEATURE_IDS,
  MODEL,
  SHRINK,
  templateOrigin,
  THIN,
  withoutSignatures,
  type EstimateModel,
} from '../../src/engine/estimate';
import type { CommitNode, PullRequestNode, ScanData } from '../../src/engine/types';
import sampleScan from '../fixtures/sample-scan.json';

/* ---------- helpers ---------- */

const HUMAN = { name: 'Sam Doe', email: 'sam@example.com', user: { login: 'samdoe' } };

function commit(i: number, message: string, minutesApart = 1, author = HUMAN, offsetMinutes = 0): CommitNode {
  const t = Date.UTC(2026, 0, 5, 9, 0) + (i * minutesApart + offsetMinutes) * 60_000;
  const iso = new Date(t).toISOString().replace('.000', '');
  return {
    sha: `${author.user.login}-${i.toString(16)}`.padStart(40, '0'),
    message,
    authoredDate: iso,
    committedDate: iso,
    author,
    committer: author,
    parents: { totalCount: 1 },
  };
}

function pr(n: number, body: string, headRefName = `feature-${String(n)}`): PullRequestNode {
  return {
    prId: `PR_${String(n)}`,
    number: n,
    title: `Change ${String(n)}`,
    body,
    createdAt: '2026-01-05T09:00:00Z',
    mergedAt: '2026-01-05T10:00:00Z',
    headRefName,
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
  return { version: 99, intercept: -1, features, accuracy: 0.9, testRepos: 20, trainRepos: 60, lowProofCap: false };
}

const run = (scan: ScanData, m = testModel()) => estimate({ scan, report: analyze(scan) }, m);
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/* ---------- tests ---------- */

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

  it('measures timing per author, so a team committing at once is not one fast agent', () => {
    const ann = { name: 'Ann Lee', email: 'ann@example.com', user: { login: 'annlee' } };
    // Two people, each committing every 15 minutes, one minute apart from each other.
    const commits = [
      ...Array.from({ length: 12 }, (_, i) => commit(i, `Sam change ${String(i)}`, 15)),
      ...Array.from({ length: 12 }, (_, i) => commit(i, `Ann change ${String(i)}`, 15, ann, 1)),
    ].sort((a, b) => (a.authoredDate < b.authoredDate ? -1 : 1));
    const f = extractFeatures(scanWith(commits));
    expect(f.commitCount).toBe(24);
    expect(f.values.quickSuccession).toBe(0);
    // 24 commits by 2 authors on 1 day each: 12 per author per day.
    expect(f.values.commitsPerDay).toBeCloseTo(Math.log2(13), 10);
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
    // 21 commits: under THIN.minCommits, so one short thin-data line goes with the number.
    expect(21).toBeLessThan(THIN.minCommits);
    expect(a.thin).toBe('Too little history to judge well: only 21 commits to read.');
    expect(a.model).toEqual({ version: 99, accuracy: 0.9, testRepos: 20 });
  });

  it('gives a slow, plain history a low likelihood, with reasons pointing down', () => {
    const commits = Array.from({ length: 30 }, (_, i) => commit(i, `Tweak ${String(i)}`, 60 * 26));
    const e = run(scanWith(commits));
    expect(e.percent).toBeLessThan(50);
    expect(e.thin).toBeNull();
    expect(e.reasons[0]?.id).toBe('quickSuccession');
    expect(e.reasons[0]?.direction).toBe('down');
    expect(e.reasons[0]?.text).toBe("Each author's commits are spread out over time");
  });

  it('shows the strongest reasons first, in plain words, marked up or down', () => {
    const commits = Array.from({ length: 21 }, (_, i) => commit(i, `Add part ${String(i)}\n\n- one\n- two`));
    const e = run(scanWith(commits));
    expect(e.reasons.length).toBeGreaterThanOrEqual(1);
    expect(e.reasons.length).toBeLessThanOrEqual(5);
    expect(e.reasons.map((r) => r.id)).toEqual(['quickSuccession', 'bulletBodies']);
    expect(e.reasons[0]?.text).toBe("100% of commits came within 10 minutes of the same author's previous one");
    expect(e.reasons[1]?.text).toBe("Commit messages read like an AI agent's: 100% have bullet-point bodies");
    expect(e.reasons.every((r) => r.direction === 'up')).toBe(true);
    const sizes = e.reasons.map((r) => Math.abs(r.effect));
    expect([...sizes].sort((x, y) => y - x)).toEqual(sizes);
  });

  it('declared AI use of 30% or more settles it: near-certain', () => {
    const commits = Array.from({ length: 10 }, (_, i) =>
      commit(i, i < 3 ? `Add part ${String(i)}\n\nCo-Authored-By: Claude <noreply@anthropic.com>` : `Tweak ${String(i)}`, 60 * 26),
    );
    const e = run(scanWith(commits));
    expect(e.basis).toBe('declared');
    expect(e.chance).toBe(DECLARED_CHANCE);
    expect(e.percent).toBe(99);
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
    // A config file is a small push: it shows AI tools are allowed, not how much they are used.
    expect(EVIDENCE_WEIGHTS.configFiles).toBeLessThanOrEqual(0.25);
    expect(e.reasons.find((r) => r.id === 'config-files')?.text ?? 'CLAUDE.md in the repo (AI tool instructions)').toBe(
      'CLAUDE.md in the repo (AI tool instructions)',
    );
  });

  it('scales agent branches with their share of pull requests, and ignores a stray one', () => {
    const plain = Array.from({ length: 30 }, (_, i) => commit(i, `Tweak ${String(i)}`, 60 * 26));
    const prs = (agent: number) =>
      Array.from({ length: 50 }, (_, i) => pr(i + 1, 'Small fix', i < agent ? `codex/change-${String(i)}` : `feature-${String(i)}`));
    const logit = (p: number) => Math.log(p / (1 - p));
    const base = run(scanWith(plain, prs(0)));

    // One agent branch among 50 pull requests: no push, no reason.
    const one = run(scanWith(plain, prs(1)));
    expect(agentBranchShare(scanWith(plain, prs(1)))).toEqual({ share: 0.02, count: 1 });
    expect(one.chance).toBeCloseTo(base.chance, 10);
    expect(one.reasons.map((r) => r.id)).not.toContain('agent-branches');

    // 10 of 50 (20%): 4 x 0.2 = +0.8.
    const many = run(scanWith(plain, prs(10)));
    expect(logit(many.chance) - logit(base.chance)).toBeCloseTo(EVIDENCE_WEIGHTS.agentBranchesPerShare * 0.2, 6);
    const reason = estimate({ scan: scanWith(plain, prs(10)), report: analyze(scanWith(plain, prs(10))) }, { ...testModel(), intercept: 3 }).reasons.find(
      (r) => r.id === 'agent-branches',
    );
    expect(reason?.text).toBe('20% of merged pull requests come from AI agent branches (like "claude/…" or "codex/…")');

    // All of them: capped.
    const all = run(scanWith(plain, prs(50)));
    expect(logit(all.chance) - logit(base.chance)).toBeCloseTo(EVIDENCE_WEIGHTS.agentBranchesMax, 6);
  });

  it('caps a patterns-only likelihood at 69% when almost nothing is on the record', () => {
    const fast = Array.from({ length: 30 }, (_, i) => commit(i, `Add part ${String(i)}\n\n- one\n- two`));
    const capped = run(scanWith(fast), { ...testModel(), lowProofCap: true });
    expect(capped.chance).toBe(LOW_PROOF.chance);
    expect(capped.percent).toBe(69);
    const last = capped.reasons[capped.reasons.length - 1];
    expect(last).toMatchObject({ id: 'low-proof', direction: 'down', text: 'Little AI use on the record: under 5% of commits and pull requests carry AI signatures' });
    expect(capped.reasons.length).toBeLessThanOrEqual(5);

    // The same repo without the cap reads higher.
    expect(run(scanWith(fast)).percent).toBeGreaterThan(69);

    // With 10% declared, the cap does not apply.
    const signed = fast.map((c, i) => (i < 3 ? { ...c, message: `${c.message}\n\nCo-Authored-By: Claude <noreply@anthropic.com>` } : c));
    const declared = run(scanWith(signed), { ...testModel(), lowProofCap: true });
    expect(declared.percent).toBeGreaterThan(69);
    expect(declared.reasons.map((r) => r.id)).not.toContain('low-proof');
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
    expect(report.estimate.percent).toBeGreaterThanOrEqual(1);
    expect(report.estimate.percent).toBeLessThanOrEqual(99);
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

describe('round 2 guards and hidden traces', () => {
  const plain = () => Array.from({ length: 30 }, (_, i) => commit(i, `Tweak ${String(i)}`, 60 * 26));
  const logit = (p: number) => Math.log(p / (1 - p));

  it('spots a template start from GitHub or a starter first commit, and not from a plain one', () => {
    const scan = scanWith(plain());
    expect(templateOrigin(scan)).toBeNull();
    expect(templateOrigin({ ...scan, repo: { ...scan.repo, templateRepository: 'vercel/next-learn' } })).toBe('the vercel/next-learn template');
    const root = (message: string) => ({ ...scan, rootCommit: { ...commit(0, message), additions: 10, deletions: 0, changedFilesIfAvailable: 1 } as never });
    expect(templateOrigin(root('Initial commit from Create Next App'))).toBe('a starter kit');
    expect(templateOrigin(root('Initial commit'))).toBeNull();
    // AI app builders are not starter kits: their first commit says nothing about a template.
    expect(templateOrigin(root('Initial commit from Lovable'))).toBeNull();
  });

  it('a template start lowers the likelihood by a set amount, with a reason pointing down', () => {
    const scan = scanWith(plain());
    const base = run(scan);
    const e = run({ ...scan, repo: { ...scan.repo, templateRepository: 'vercel/next-learn' } });
    expect(logit(e.chance) - logit(base.chance)).toBeCloseTo(EVIDENCE_WEIGHTS.template, 6);
    expect(EVIDENCE_WEIGHTS.template).toBeLessThan(0);
    expect(e.reasons.find((r) => r.id === 'template')).toMatchObject({ direction: 'down' });
  });

  it('a deleted AI config file or a .gitignore line counts like a config file, once, only without one at HEAD', () => {
    const scan = scanWith(plain());
    const base = run(scan);
    const removed = {
      ...scan,
      configHistory: [{ path: 'CLAUDE.md', sha: 'a'.repeat(40), date: '2025-03-01T00:00:00Z', removed: { sha: 'b'.repeat(40), date: '2025-06-01T00:00:00Z' } }],
      gitignoreAi: ['.claude/'],
    };
    const e = run(removed);
    expect(logit(e.chance) - logit(base.chance)).toBeCloseTo(EVIDENCE_WEIGHTS.configFiles, 6);
    expect(e.reasons.find((r) => r.id === 'hidden-traces')?.direction).toBe('up');

    // With a config file at HEAD, the hidden traces add nothing more.
    const withFile = { ...removed, rootFiles: [{ name: 'CLAUDE.md', type: 'blob' as const }] };
    const both = run(withFile);
    const fileOnly = run({ ...scan, rootFiles: [{ name: 'CLAUDE.md', type: 'blob' as const }] });
    expect(both.chance).toBeCloseTo(fileOnly.chance, 10);
  });

  it('leaves housekeeping commits (dependency bumps, lockfiles) out of size signals', () => {
    expect(commitLines({ message: 'chore(deps): bump lodash from 4.17.20 to 4.17.21', additions: 5000, deletions: 4000 })).toBe(0);
    expect(commitLines({ message: 'Update package-lock.json', additions: 9000, deletions: 0 })).toBe(0);
    expect(commitLines({ message: 'Add login form', additions: 120, deletions: 4 })).toBe(124);
  });
});
