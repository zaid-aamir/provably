/**
 * Everything in a Report that is NOT proof: the commits-over-time series, Patterns, "questions
 * to ask" and the "what this can't detect" notes. None of it changes a percentage.
 *
 * Wording rules (CLAUDE.md): describe commits, PRs and time windows, never people; offer
 * innocent explanations; questions are about the work and the process, never accusations.
 * Pure and deterministic: dates come only from ScanData.
 */
import { commitUrl, commitsUrl, compareUrl, prUrl, repoUrl } from './github-urls';
import type { RepoRef } from './repo';
import type {
  CommitNode,
  CommitSeries,
  Evidence,
  GitHubUrl,
  Link,
  Note,
  Pattern,
  PrCoverage,
  Question,
  ScanData,
  SeriesBucket,
} from './types';

/** Thresholds for Patterns. Named so the About page and tests can quote them. */
export const PATTERN_THRESHOLDS = {
  /** A burst = at least burstMinCommits commits authored within burstWindowHours. */
  burstWindowHours: 3,
  burstMinCommits: 10,
  /** Single drop: one commit added at least this share of all added lines... */
  singleDropShare: 0.8,
  /** ...and the history added at least this many lines (tiny repos are skipped). */
  singleDropMinLines: 1000,
  /** Large first commit: the root commit added at least this many lines... */
  largeFirstCommitLines: 5000,
  /** ...or touched at least this many files. */
  largeFirstCommitFiles: 100,
  /** Short history: the default branch has at most this many commits. */
  shortHistoryMaxCommits: 5,
  /** Links listed per pattern. */
  maxLinks: 5,
} as const;

/** Chart bucket size from the sample's time span. */
export const SERIES_DAY_MAX_DAYS = 62;
export const SERIES_WEEK_MAX_DAYS = 732;

/** Branch prefixes agents use for their PR branches. */
const AGENT_BRANCH = /^(claude|copilot|codex|cursor|devin|jules)\//i;

const DAY_MS = 86_400_000;

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;
const dateOnly = (iso: string) => iso.slice(0, 10);
const refOf = (scan: ScanData): RepoRef => ({ owner: scan.repo.owner, name: scan.repo.name });
const parse = (iso: string | null | undefined): number => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN);

/* ========================================================================================
 * Series
 * ======================================================================================== */

/** Which part of the timeline had PR data for SquashTrace credit. */
export function prCoverage(scan: ScanData): PrCoverage {
  if (scan.limits.warnings.includes('prs_unavailable')) return { kind: 'none' };
  const created = scan.prs.map((p) => p.createdAt).sort();
  const oldest = created[0];
  if (scan.limits.hit.prs && oldest !== undefined) return { kind: 'since', createdFrom: oldest };
  return { kind: 'all' };
}

function bucketStart(ms: number, interval: CommitSeries['interval']): number {
  const d = new Date(ms);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (interval === 'day') return day;
  if (interval === 'week') return day - ((d.getUTCDay() + 6) % 7) * DAY_MS; // Monday
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

function nextBucket(ms: number, interval: CommitSeries['interval']): number {
  if (interval === 'day') return ms + DAY_MS;
  if (interval === 'week') return ms + 7 * DAY_MS;
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Commits over time (sampled commits, committedDate, UTC), with declared counts per bucket. */
export function buildSeries(scan: ScanData, evidence: readonly Evidence[]): CommitSeries {
  const declared = new Set<string>();
  for (const e of evidence) if (e.tier !== 'C' && e.counts.commit !== null) declared.add(e.counts.commit);

  const points = scan.commits
    .filter((c) => c !== null)
    .map((c) => ({ sha: c.sha, ms: parse(c.committedDate) }))
    .filter((p) => Number.isFinite(p.ms));
  const base = { basis: 'committedDate' as const, prCoverage: prCoverage(scan) };
  if (points.length === 0) return { interval: 'day', ...base, buckets: [] };

  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.ms < min) min = p.ms;
    if (p.ms > max) max = p.ms;
  }
  const days = (max - min) / DAY_MS;
  const interval: CommitSeries['interval'] =
    days <= SERIES_DAY_MAX_DAYS ? 'day' : days <= SERIES_WEEK_MAX_DAYS ? 'week' : 'month';

  const counts = new Map<number, { total: number; declared: number }>();
  for (const p of points) {
    const k = bucketStart(p.ms, interval);
    const c = counts.get(k) ?? { total: 0, declared: 0 };
    c.total++;
    if (declared.has(p.sha)) c.declared++;
    counts.set(k, c);
  }
  const buckets: SeriesBucket[] = [];
  const last = bucketStart(max, interval);
  for (let k = bucketStart(min, interval); k <= last; k = nextBucket(k, interval)) {
    const c = counts.get(k);
    buckets.push({ start: new Date(k).toISOString().slice(0, 10), total: c?.total ?? 0, declared: c?.declared ?? 0 });
  }
  return { interval, ...base, buckets };
}

/* ========================================================================================
 * Patterns
 * ======================================================================================== */

function links(list: Link[]): [Link, ...Link[]] | null {
  const [first, ...rest] = list.slice(0, PATTERN_THRESHOLDS.maxLinks);
  return first ? [first, ...rest] : null;
}

function historyUrl(scan: ScanData): GitHubUrl {
  const ref = refOf(scan);
  return scan.repo.defaultBranch ? commitsUrl(ref, scan.repo.defaultBranch) : repoUrl(ref);
}

interface Burst {
  commits: Array<{ sha: string; ms: number; date: string }>;
}

/** Non-overlapping windows of burstWindowHours holding at least burstMinCommits commits. */
export function findBursts(commits: readonly CommitNode[]): Burst[] {
  const { burstWindowHours, burstMinCommits } = PATTERN_THRESHOLDS;
  const windowMs = burstWindowHours * 3_600_000;
  const pts = commits
    .filter((c) => c !== null && c.parents.totalCount < 2) // merge commits are not authored work
    .map((c) => ({ sha: c.sha, ms: parse(c.authoredDate), date: c.authoredDate }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms || (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0));
  const out: Burst[] = [];
  let i = 0;
  while (i < pts.length) {
    const start = pts[i];
    if (!start) break;
    let j = i;
    while (j + 1 < pts.length && (pts[j + 1]?.ms ?? Infinity) - start.ms <= windowMs) j++;
    if (j - i + 1 >= burstMinCommits) {
      out.push({ commits: pts.slice(i, j + 1) });
      i = j + 1;
    } else {
      i++;
    }
  }
  return out;
}

function burstPattern(scan: ScanData): Pattern | null {
  const ref = refOf(scan);
  const bursts = findBursts(scan.commits);
  if (bursts.length === 0) return null;
  const { burstWindowHours: h, burstMinCommits: min } = PATTERN_THRESHOLDS;
  const biggest = Math.max(...bursts.map((b) => b.commits.length));
  const ranked = [...bursts].sort((a, b) => b.commits.length - a.commits.length);
  const l = links(
    ranked.map((b) => {
      const first = b.commits[0];
      const last = b.commits[b.commits.length - 1];
      return {
        label: `${plural(b.commits.length, 'commit')} from ${first ? dateOnly(first.date) : ''}`,
        url: first && last ? compareUrl(ref, first.sha, last.sha) : historyUrl(scan),
      };
    }),
  );
  if (!l) return null;
  return {
    id: 'pattern-commit-burst',
    kind: 'commit-burst',
    title: 'Bursts of commits in short time windows',
    description:
      `${plural(bursts.length, 'window')} of ${String(h)} hours or less ${bursts.length === 1 ? 'holds' : 'each hold'} ` +
      `${String(min)} or more commits (the largest holds ${String(biggest)}). This can come from work prepared ` +
      'elsewhere and committed at once, a rebase or history import, or simply a focused working session. ' +
      'It does not change the percentage.',
    data: [
      { label: 'Bursts', value: bursts.length },
      { label: 'Largest burst (commits)', value: biggest },
      { label: 'Window (hours)', value: h },
      { label: 'Minimum commits per burst', value: min },
    ],
    links: l,
  };
}

function singleDropPattern(scan: ScanData): Pattern | null {
  const { singleDropShare, singleDropMinLines } = PATTERN_THRESHOLDS;
  if (scan.limits.hit.commits || scan.commits.length < 2) return null; // needs the whole history
  const work = scan.commits.filter((c) => c !== null && c.parents.totalCount < 2);
  if (work.length < 2 || !work.every((c) => typeof c.additions === 'number')) return null;
  let total = 0;
  let top: CommitNode | null = null;
  for (const c of work) {
    total += c.additions ?? 0;
    if (!top || (c.additions ?? 0) > (top.additions ?? 0)) top = c;
  }
  if (!top || total < singleDropMinLines) return null;
  const share = (top.additions ?? 0) / total;
  if (share < singleDropShare) return null;
  const pct = Math.floor(share * 100);
  return {
    id: 'pattern-single-drop',
    kind: 'single-drop',
    title: 'Most of the code arrived in one commit',
    description:
      `One commit added ${String(pct)}% of all lines added in this history ` +
      `(${String(top.additions ?? 0)} of ${String(total)}). Code moved in from another repository, ` +
      'a project template, or work squashed before the first push looks the same. ' +
      'It does not change the percentage.',
    data: [
      { label: 'Lines added by that commit', value: top.additions ?? 0 },
      { label: 'Lines added in the whole history', value: total },
      { label: 'Share', value: `${String(pct)}%` },
      { label: 'Non-merge commits in history', value: work.length },
    ],
    links: [{ label: `Commit ${top.sha.slice(0, 7)}`, url: commitUrl(refOf(scan), top.sha) }],
  };
}

function largeFirstCommitPattern(scan: ScanData): Pattern | null {
  const root = scan.rootCommit;
  if (!root) return null; // only when root stats exist
  const { largeFirstCommitLines, largeFirstCommitFiles } = PATTERN_THRESHOLDS;
  const files = root.changedFiles;
  const big = root.additions >= largeFirstCommitLines || (typeof files === 'number' && files >= largeFirstCommitFiles);
  if (!big) return null;
  const filesText = typeof files === 'number' ? `across ${plural(files, 'file')}` : '(file count unavailable)';
  return {
    id: 'pattern-large-first-commit',
    kind: 'large-first-commit',
    title: 'The first commit is very large',
    description:
      `The first commit added ${String(root.additions)} lines ${filesText}. Projects imported from ` +
      'another system, generated scaffolding, or code written before the repository was created look ' +
      'the same. It does not change the percentage.',
    data: [
      { label: 'Lines added', value: root.additions },
      { label: 'Files changed', value: typeof files === 'number' ? files : 'unknown' },
      { label: 'Date', value: dateOnly(root.committedDate) },
    ],
    links: [{ label: `First commit ${root.sha.slice(0, 7)}`, url: commitUrl(refOf(scan), root.sha) }],
  };
}

function shortHistoryPattern(scan: ScanData): Pattern | null {
  const total = scan.repo.totalCommits;
  if (total === null || total < 1 || total > PATTERN_THRESHOLDS.shortHistoryMaxCommits) return null;
  return {
    id: 'pattern-short-history',
    kind: 'short-history',
    title: 'Very short history',
    description:
      `The default branch has only ${plural(total, 'commit')}. A short history shows little about how ` +
      'the code was built: it may be new, or developed somewhere else first. It does not change the percentage.',
    data: [{ label: 'Commits', value: total }],
    links: [{ label: 'Commit history', url: historyUrl(scan) }],
  };
}

function agentBranchPattern(scan: ScanData): Pattern | null {
  const ref = refOf(scan);
  const hits = scan.prs
    .filter((p) => p !== null && AGENT_BRANCH.test(p.headRefName))
    .sort((a, b) => (a.mergedAt < b.mergedAt ? 1 : a.mergedAt > b.mergedAt ? -1 : b.number - a.number));
  if (hits.length === 0) return null;
  const byPrefix = new Map<string, number>();
  for (const p of hits) {
    const prefix = `${(AGENT_BRANCH.exec(p.headRefName)?.[1] ?? '').toLowerCase()}/`;
    byPrefix.set(prefix, (byPrefix.get(prefix) ?? 0) + 1);
  }
  const l = links(hits.map((p) => ({ label: `PR #${String(p.number)}`, url: prUrl(ref, p.number) })));
  if (!l) return null;
  return {
    id: 'pattern-agent-branch-names',
    kind: 'agent-branch-names',
    title: 'Pull requests from agent-style branch names',
    description:
      `${plural(hits.length, 'merged pull request')} came from ${hits.length === 1 ? 'a branch' : 'branches'} named the way AI agents name ` +
      'theirs (for example "claude/…" or "copilot/…"). Anyone can pick such a name by hand, so this is a ' +
      'hint, not proof. It does not change the percentage.',
    data: [...byPrefix.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([label, value]) => ({ label, value })),
    links: l,
  };
}

function unverifiedPattern(unverified: readonly Evidence[]): Pattern | null {
  if (unverified.length === 0) return null;
  const byTool = new Map<string, number>();
  for (const e of unverified) byTool.set(e.tool, (byTool.get(e.tool) ?? 0) + 1);
  const l = links(
    unverified.map((e) => ({
      label: e.subject.type === 'pr' ? `PR #${String(e.subject.number)}` : e.subject.type === 'commit' ? `Commit ${e.subject.sha.slice(0, 7)}` : e.subject.path,
      url: e.url,
    })),
  );
  if (!l) return null;
  return {
    id: 'pattern-unverified-agents',
    kind: 'unverified-agents',
    title: 'Possible agents that cannot be verified',
    description:
      `${plural(unverified.length, 'item')} mention automation that may be an AI agent, but there is no ` +
      "public way to confirm what it is (for example an organisation's internal bot). They are listed " +
      'here and never counted.',
    data: [...byTool.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([label, value]) => ({ label, value })),
    links: l,
  };
}

/** All patterns, in a fixed order. */
export function buildPatterns(scan: ScanData, unverified: readonly Evidence[]): Pattern[] {
  return [
    singleDropPattern(scan),
    largeFirstCommitPattern(scan),
    shortHistoryPattern(scan),
    burstPattern(scan),
    agentBranchPattern(scan),
    unverifiedPattern(unverified),
  ].filter((p): p is Pattern => p !== null);
}

/* ========================================================================================
 * Questions to ask
 * ======================================================================================== */

/** Neutral prompts about the work and the process. Never accusations, never a person. */
export function buildQuestions(
  patterns: readonly Pattern[],
  evidence: readonly Evidence[],
  repoEvidence: readonly Evidence[],
): Question[] {
  const out: Question[] = [];
  const ids = (kinds: string[]) => patterns.filter((p) => kinds.includes(p.kind)).map((p) => p.id);
  const ask = (id: string, text: string, patternIds: string[], evidenceIds: string[] = []) => {
    if (patternIds.length + evidenceIds.length > 0) out.push({ id, text, basis: { patternIds, evidenceIds } });
  };

  ask(
    'q-ai-review',
    'Some commits or pull requests declare AI help. How was that work reviewed and tested before it was merged?',
    [],
    evidence.filter((e) => e.tier !== 'C').slice(0, 3).map((e) => e.id),
  );
  ask(
    'q-ai-config',
    'The repository includes AI tool configuration files. How are AI tools used in the day-to-day work on this project?',
    [],
    repoEvidence.map((e) => e.id),
  );
  ask(
    'q-code-origin',
    'Much of the code arrived in a single commit. Where was it developed before that, and how did it take shape?',
    ids(['single-drop', 'large-first-commit']),
  );
  ask(
    'q-short-history',
    'The history here is short. Is there earlier history or related work elsewhere that shows how the project developed?',
    ids(['short-history']),
  );
  ask(
    'q-commit-bursts',
    'Several commits landed within a few hours of each other. How was this work planned and split into commits?',
    ids(['commit-burst']),
  );
  ask(
    'q-agent-branches',
    'Some pull requests came from agent-style branch names. Which parts of the work involved an agent, and how was its output checked?',
    ids(['agent-branch-names']),
  );
  ask(
    'q-automation',
    'Some changes mention automation that could not be identified. What does that automation do in this project?',
    ids(['unverified-agents']),
  );
  return out;
}

/* ========================================================================================
 * Notes ("What this can't detect", sample size, partial data, repo facts)
 * ======================================================================================== */

const WARNING_TEXT: Readonly<Record<string, string>> = {
  prs_unavailable: 'The pull request list could not be fetched, so pull request numbers and SquashTrace are missing.',
  pr_commits_partial:
    "Some pull requests' own commits could not be fetched, so AI notes hidden by squash merges may be missed for them.",
  root_commit_unavailable: 'The first commit could not be fetched, so the first-commit size check was skipped.',
  files_unavailable: "The repository's files could not be listed, so AI config files were not checked.",
  commits_partial: 'Some pages of commits could not be fetched, so the commit sample is smaller than usual.',
  stats_unavailable: 'Commit sizes were not available, so the size checks were skipped.',
  size_capped: "This repository's data was too large to fetch in full, so some pages were left out.",
  total_unknown: "GitHub could not count this repository's full history in time, so the total is unknown.",
};

export function buildNotes(scan: ScanData, coverage: PrCoverage): Note[] {
  const ref = refOf(scan);
  const { repo, limits } = scan;
  const notes: Note[] = [
    {
      id: 'note-undeclared',
      kind: 'cannot-detect',
      text:
        'Undeclared AI use is invisible to Provably. A low or zero number means no declaration was found, ' +
        'not that no AI was used.',
    },
    {
      id: 'note-amount',
      kind: 'cannot-detect',
      text: 'A declaration shows that an AI tool was involved in a commit or pull request, not how much of it the tool wrote.',
    },
    {
      id: 'note-editable',
      kind: 'cannot-detect',
      text: 'Commit authors, dates and messages can be edited before they are pushed. Provably reports what the public history says.',
    },
  ];

  const total = repo.totalCommits;
  notes.push({
    id: 'note-sample-commits',
    kind: 'sample',
    text:
      `Commit numbers cover the latest ${plural(scan.commits.length, 'commit')}` +
      (repo.defaultBranch ? ` on ${repo.defaultBranch}` : '') +
      (total !== null ? ` (of ${String(total)} in total)` : '') +
      '.',
    url: historyUrl(scan),
  });
  const totalPrs = repo.totalMergedPrs;
  notes.push({
    id: 'note-sample-prs',
    kind: 'sample',
    text:
      `Pull request numbers cover the latest ${plural(scan.prs.length, 'merged pull request')}, by creation date` +
      (totalPrs !== null ? ` (of ${String(totalPrs)} in total)` : '') +
      '.',
    url: `${repoUrl(ref)}/pulls?q=is%3Apr+is%3Amerged`,
  });
  if (coverage.kind === 'since') {
    notes.push({
      id: 'note-pr-coverage',
      kind: 'sample',
      text:
        `Pull request data starts with pull requests created on ${dateOnly(coverage.createdFrom)}. ` +
        'For older squash-merged work, only the commit messages were checked.',
    });
  }

  for (const w of limits.warnings) {
    notes.push({
      id: `note-warning-${w.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}`,
      kind: 'partial-data',
      text: WARNING_TEXT[w] ?? 'Part of the data for this scan could not be fetched.',
    });
  }
  if (limits.hit.budget) {
    notes.push({
      id: 'note-budget',
      kind: 'partial-data',
      text: 'The scan reached its limit of GitHub requests, so some data was not fetched.',
    });
  }
  const capped = limits.hit.commitsPerPr.length;
  if (capped > 0) {
    notes.push({
      id: 'note-commits-per-pr',
      kind: 'partial-data',
      text:
        `${plural(capped, 'pull request has', 'pull requests have')} more than ${String(limits.caps.commitsPerPr)} ` +
        `commits; only the first ${String(limits.caps.commitsPerPr)} of each were checked.`,
    });
  }

  if (scan.requested.toLowerCase() !== repo.nameWithOwner.toLowerCase()) {
    notes.push({
      id: 'note-renamed',
      kind: 'repo',
      text: `This repository was renamed or moved: you asked for ${scan.requested}, GitHub now calls it ${repo.nameWithOwner}.`,
      url: repoUrl(ref),
    });
  }
  if (repo.isFork) {
    notes.push({
      id: 'note-fork',
      kind: 'repo',
      text: 'This repository is a fork, so its history can include work from the original project.',
      url: repoUrl(ref),
    });
  }
  if (repo.isArchived) {
    notes.push({ id: 'note-archived', kind: 'repo', text: 'This repository is archived (read-only).', url: repoUrl(ref) });
  }
  if (repo.aiNotesRef) {
    notes.push({
      id: 'note-ai-notes',
      kind: 'repo',
      text: 'This repository has Git AI notes (refs/notes/ai). Provably does not read them yet.',
    });
  }
  return notes;
}
