import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  analyze,
  detectCommit,
  findBursts,
  isGitHubUrl,
  PATTERN_THRESHOLDS,
  REPORT_SCHEMA_VERSION,
  type CommitNode,
  type Evidence,
  type EvidenceCounts,
  type EvidenceSource,
  type GitActor,
  type Headline,
  type PrCoverage,
  type Report,
  type ScanData,
  type Tier,
} from '../../src/engine';
import sampleJson from '../fixtures/sample-scan.json';
import mergeStylesJson from '../fixtures/merge-styles-scan.json';
import truncatedJson from '../fixtures/truncated-scan.json';

const sample: ScanData = sampleJson;
const mergeStyles: ScanData = mergeStylesJson;
const truncated: ScanData = truncatedJson;

const FIXTURES: Array<[string, ScanData]> = [
  ['sample-scan', sample],
  ['merge-styles-scan', mergeStyles],
  ['truncated-scan', truncated],
];

interface ExpectedItem {
  tier: Tier;
  tool: string;
  source: EvidenceSource;
  at: string | number;
  prCommit?: string;
  counts: EvidenceCounts;
  squashTrace: boolean;
}
interface Expected {
  headline: { commits: Headline; prs: Headline };
  evidence: ExpectedItem[];
  repoEvidence: Array<{ tool: string; path: string }>;
  unverified: ExpectedItem[];
  prCoverage: PrCoverage;
}

const readExpected = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/expected/${name}.json`, import.meta.url), 'utf8')) as Expected;

/** An evidence item in the expected-file shape. */
function asExpected(e: Evidence): ExpectedItem {
  const s = e.subject;
  const at = s.type === 'commit' ? s.sha : s.type === 'pr' ? s.number : s.path;
  const item: ExpectedItem = { tier: e.tier, tool: e.tool, source: e.source, at, counts: e.counts, squashTrace: e.squashTrace };
  if (s.type === 'pr' && s.commitSha !== undefined) item.prCommit = s.commitSha;
  return item;
}
const loc = (e: ExpectedItem) => `${e.source}|${String(e.at)}|${e.prCommit ?? ''}`;

/** Human emails and logins in a scan (anything that is not an AI identity). */
function humanIdentities(scan: ScanData): string[] {
  const out = new Set<string>();
  const actor = (a: GitActor | null) => {
    if (!a) return;
    if (a.user) out.add(a.user.login);
    if (a.email && detectCommit({ message: '', author: a, committer: null }).length === 0) out.add(a.email);
  };
  const commit = (c: CommitNode | null) => {
    if (!c) return;
    actor(c.author);
    actor(c.committer);
  };
  scan.commits.forEach(commit);
  commit(scan.rootCommit);
  for (const p of scan.prs) {
    commit(p.mergeCommit);
    // Fixture human logins all look like "name-example"; a bare "copilot" User is checked elsewhere.
    if (p.author && p.author.__typename !== 'Bot' && p.author.login.includes('-')) out.add(p.author.login);
  }
  for (const g of scan.prCommits) for (const n of g.commits.nodes) commit(n.commit);
  return [...out];
}

describe.each(FIXTURES)('analyze(%s)', (name, scan) => {
  const report = analyze(scan);
  const exp = readExpected(name);

  it('matches the expected headlines exactly', () => {
    expect(report.headline).toEqual(exp.headline);
  });

  it('has every expected tier A/B item and no other location', () => {
    const got = report.evidence.map(asExpected);
    for (const want of exp.evidence) expect(got, JSON.stringify(want)).toContainEqual(want);
    const allowed = new Map(exp.evidence.map((e) => [loc(e), e]));
    for (const g of got) {
      const want = allowed.get(loc(g));
      expect(want, `unexpected location ${loc(g)}`).toBeDefined();
      expect({ counts: g.counts, squashTrace: g.squashTrace }).toEqual({ counts: want?.counts, squashTrace: want?.squashTrace });
    }
  });

  it('lists config files as repo evidence and tier C items as unverified', () => {
    expect(report.repoEvidence.map((e) => ({ tool: e.tool, path: e.subject.type === 'file' ? e.subject.path : '' }))).toEqual(exp.repoEvidence);
    const key = (e: ExpectedItem) => `${e.tier}|${e.tool}|${e.source}|${String(e.at)}`;
    expect(report.unverified.map((e) => key(asExpected(e))).sort()).toEqual(exp.unverified.map(key).sort());
    for (const e of report.unverified) expect(e.counts).toEqual({ commit: null, pr: null });
  });

  it('marks PR coverage for the chart', () => {
    expect(report.series.prCoverage).toEqual(exp.prCoverage);
  });

  it('links every claim to GitHub and uses unique HTML-safe ids', () => {
    const all = [...report.evidence, ...report.repoEvidence, ...report.unverified];
    for (const e of all) {
      expect(isGitHubUrl(e.url), e.url).toBe(true);
      expect(e.url.startsWith(report.repo.url), e.url).toBe(true);
      expect(e.id).toMatch(/^[A-Za-z0-9-]+$/);
    }
    const ids = [...all.map((e) => e.id), ...report.patterns.map((p) => p.id), ...report.questions.map((q) => q.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of report.patterns) {
      expect(p.links.length).toBeGreaterThan(0);
      for (const l of p.links) expect(isGitHubUrl(l.url), l.url).toBe(true);
    }
    for (const n of report.notes) if (n.url !== undefined) expect(isGitHubUrl(n.url)).toBe(true);
  });

  it('never contains a human email or login', () => {
    const text = JSON.stringify({ ...report, source: undefined });
    for (const id of humanIdentities(scan)) expect(text.includes(id), id).toBe(false);
  });

  it('lists evidence newest first', () => {
    const dates = report.evidence.map((e) => e.date ?? '');
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('tool counts are proof only and match the evidence', () => {
    for (const t of report.tools) {
      const items = report.evidence.filter((e) => e.tool === t.tool);
      expect(t.commits).toBe(new Set(items.map((e) => e.counts.commit).filter((x) => x !== null)).size);
      expect(t.prs).toBe(new Set(items.map((e) => e.counts.pr).filter((x) => x !== null)).size);
      expect(t.files).toBe(report.repoEvidence.filter((e) => e.tool === t.tool).length);
    }
  });

  it('series totals cover the sample and declared counts match the commits headline', () => {
    const total = report.series.buckets.reduce((s, b) => s + b.total, 0);
    const declared = report.series.buckets.reduce((s, b) => s + b.declared, 0);
    expect(total).toBe(scan.commits.length);
    expect(declared).toBe(report.headline.commits.declared);
  });

  it('questions point at real patterns or evidence', () => {
    const patternIds = new Set(report.patterns.map((p) => p.id));
    const evidenceIds = new Set([...report.evidence, ...report.repoEvidence].map((e) => e.id));
    for (const q of report.questions) {
      expect(q.basis.patternIds.length + q.basis.evidenceIds.length).toBeGreaterThan(0);
      for (const id of q.basis.patternIds) expect(patternIds.has(id)).toBe(true);
      for (const id of q.basis.evidenceIds) expect(evidenceIds.has(id)).toBe(true);
    }
  });

  it('carries scan facts as notes, and no disclaimer notes', () => {
    expect(report.notes.some((n) => n.kind === 'sample')).toBe(true);
    expect(report.notes.every((n) => !/undeclared|invisible|can.t (see|detect)/i.test(n.text))).toBe(true);
  });

  it('is deterministic, JSON-safe and does not change its input', () => {
    const before = JSON.stringify(scan);
    const again = analyze(JSON.parse(before) as ScanData);
    expect(again).toEqual(report);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    expect(JSON.stringify(scan)).toBe(before);
  });
});

describe('analyze: fixture details', () => {
  it('sample: renamed repo, single-drop and agent-branch patterns', () => {
    const r = analyze(sample);
    expect(r.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
    expect(r.repo.renamedFrom).toBe('Example-Org/widget-old');
    expect(r.repo.url).toBe('https://github.com/example-org/widget');
    expect(r.patterns.map((p) => p.kind)).toEqual(['single-drop', 'agent-branch-names']);
    expect(r.notes.map((n) => n.id)).toContain('note-renamed');
    expect(r.series.interval).toBe('day');
    expect(r.series.buckets).toHaveLength(61);
    // The Bugbot summary in PR 3 is review, not authorship.
    expect(r.evidence.some((e) => e.subject.type === 'pr' && e.subject.number === 3)).toBe(false);
  });

  it('sample: snippets and urls for each source', () => {
    const r = analyze(sample);
    const find = (source: EvidenceSource, tool: string) => r.evidence.find((e) => e.source === source && e.tool === tool);
    expect(find('pr-author', 'Devin')).toMatchObject({
      snippet: 'devin-ai-integration[bot]',
      url: 'https://github.com/example-org/widget/pull/1',
      date: '2026-11-10T11:00:00Z',
    });
    expect(find('pr-commit', 'Cursor')).toMatchObject({
      snippet: 'cursoragent@cursor.com',
      url: 'https://github.com/example-org/widget/pull/2/commits/b000000000000000000000000000000000000001',
      subject: { type: 'pr', number: 2, title: 'Fix parser edge case', commitSha: 'b000000000000000000000000000000000000001' },
    });
    expect(find('commit', 'Claude')?.url).toBe('https://github.com/example-org/widget/commit/a000000000000000000000000000000000000003');
    expect(r.tools.find((t) => t.tool === 'Claude')).toEqual({ tool: 'Claude', tier: 'A', commits: 2, prs: 1, files: 1 });
    expect(r.tools.find((t) => t.tool === 'declared')).toEqual({ tool: 'declared', tier: 'B', commits: 1, prs: 1, files: 0 });
  });

  it('merge-styles: unverified agents pattern, no burst from same-time rebase commits', () => {
    const r = analyze(mergeStyles);
    expect(r.patterns.map((p) => p.kind)).toEqual(['agent-branch-names', 'unverified-agents']);
    expect(r.questions.map((q) => q.id)).toEqual(['q-ai-review', 'q-ai-config', 'q-agent-branches', 'q-automation']);
    expect(r.series.interval).toBe('day');
  });

  it('truncated: large first commit with unknown file count, partial-data notes', () => {
    const r = analyze(truncated);
    expect(r.patterns.map((p) => p.kind)).toEqual(['large-first-commit']);
    expect(r.patterns[0]?.data).toContainEqual({ label: 'Files changed', value: 'unknown' });
    const ids = r.notes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['note-warning-pr-commits-partial', 'note-warning-size-capped', 'note-commits-per-pr', 'note-pr-coverage']));
  });
});

describe('analyze: edge cases', () => {
  const empty: ScanData = {
    ...sample,
    requested: 'example-org/widget',
    commits: [],
    prs: [],
    prCommits: [],
    rootCommit: null,
    rootFiles: [],
    githubDir: [],
    repo: { ...sample.repo, totalCommits: 0, totalMergedPrs: 0 },
  };

  it('an empty sample gives null percentages and no throw', () => {
    const r = analyze(empty);
    expect(r.headline.commits).toMatchObject({ declared: 0, sampleSize: 0, percentFloor: null, span: { oldest: null, newest: null } });
    expect(r.headline.prs.percentFloor).toBeNull();
    expect(r.series.buckets).toEqual([]);
    expect(r.questions).toEqual([]);
    expect(r.repo.renamedFrom).toBeNull();
  });

  it('rejects an unsupported scan schema', () => {
    expect(() => analyze({ ...sample, schemaVersion: 999 })).toThrow(/schema/);
  });

  it('a human User named claude opening a PR is not evidence', () => {
    const pr = sample.prs[1];
    if (!pr) throw new Error('fixture');
    const r = analyze({ ...empty, prs: [{ ...pr, body: '', author: { __typename: 'User', login: 'claude' } }] });
    expect(r.evidence).toEqual([]);
    const b = analyze({ ...empty, prs: [{ ...pr, body: '', author: { __typename: 'Bot', login: 'claude' } }] });
    expect(b.evidence.map((e) => [e.tool, e.source, e.snippet])).toEqual([['Claude', 'pr-author', 'claude[bot]']]);
  });

  it('PR titles have emails redacted', () => {
    const pr = sample.prs[0];
    if (!pr) throw new Error('fixture');
    const r = analyze({ ...empty, prs: [{ ...pr, title: 'Thanks jane@x.org', body: 'Made with AI' }] });
    expect(r.evidence[0]?.subject).toMatchObject({ type: 'pr', title: 'Thanks [email]' });
  });

  it('finds commit bursts and asks about them', () => {
    const base = sample.commits[1];
    if (!base) throw new Error('fixture');
    const n = PATTERN_THRESHOLDS.burstMinCommits;
    const commits: CommitNode[] = Array.from({ length: n }, (_, i) => ({
      ...base,
      sha: `f${String(i).padStart(39, '0')}`,
      authoredDate: `2026-11-01T10:${String(i * 5).padStart(2, '0')}:00Z`,
      committedDate: `2026-11-01T10:${String(i * 5).padStart(2, '0')}:00Z`,
    }));
    expect(findBursts(commits).map((b) => b.commits.length)).toEqual([n]);
    expect(findBursts(commits.slice(1))).toEqual([]);
    const r = analyze({ ...empty, commits, repo: { ...empty.repo, totalCommits: 50 } });
    const burst = r.patterns.find((p) => p.kind === 'commit-burst');
    expect(burst?.links[0]?.url).toMatch(/\/compare\/f0+\.\.\.f0+9$/);
    expect(r.questions.map((q) => q.id)).toContain('q-commit-bursts');
    expect(r.headline.commits.percentFloor).toBe(0); // patterns never change a %
  });

  it('patterns and questions never name a person', () => {
    const people = ['Sam', 'Robin', 'Claude Dupont', 'Lee', 'Pat', 'Kai', 'Ana', 'Isaac'];
    for (const [, scan] of FIXTURES) {
      const r: Report = analyze(scan);
      const text = JSON.stringify([r.patterns.map((p) => [p.title, p.description]), r.questions, r.notes]);
      for (const p of people) expect(text.includes(p), p).toBe(false);
    }
  });
});
