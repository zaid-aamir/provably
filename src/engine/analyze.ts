/**
 * analyze(scan) -> Report. Evidence, headlines, SquashTrace and crediting, following the rules
 * in ./types (EvidenceCounts, Evidence.squashTrace) and ./merge-style (classifyMerge).
 * Patterns, the chart series, questions and notes come from ./insights; the AI estimate from ./estimate.
 *
 * Pure and deterministic: same ScanData in, same Report out. No clock, no randomness.
 */
import { countDeclared, percentFloor } from './counting';
import { standardWindow } from './depth';
import { detectConfigFiles } from './config-files';
import { clip, detectCommit, detectPrAuthor, detectPrDescription, redactEmails, type Hit } from './detectors';
import { commitUrl, prCommitUrl, prUrl, repoUrl } from './github-urls';
import { buildNotes, buildPatterns, buildQuestions, buildSeries } from './insights';
import { classifyMerge, type MergeStyle } from './merge-style';
import { estimate, MODEL } from './estimate';
import { scoreCommits, whereToLook } from './leads';
import { buildTimeline, changePoint } from './timeline';
import type { TextModel } from './text-model';
import type { RepoRef } from './repo';
import {
  DECLARED_TOOL,
  REPORT_SCHEMA_VERSION,
  SCAN_SCHEMA_VERSION,
  type CommitNode,
  type Evidence,
  type EvidenceCounts,
  type EvidenceSource,
  type EvidenceSubject,
  type GitHubUrl,
  type Headline,
  type PrCommitsNode,
  type PullRequestNode,
  type Report,
  type ScanData,
  type ToolCount,
} from './types';

/** Max length of a commit/PR title shown in an evidence subject. */
export const TITLE_MAX_CHARS = 100;

/** Evidence before ids are assigned. */
type Draft = Omit<Evidence, 'id'>;

const isPresent = <T>(x: T | null | undefined): x is T => x !== null && x !== undefined;

/** Lexicographic compare for ISO dates from GitHub (all "YYYY-MM-DDTHH:MM:SSZ"). */
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function commitTitle(message: string): string {
  const first = (message.split('\n', 1)[0] ?? '').trim();
  return clip(redactEmails(first), TITLE_MAX_CHARS);
}

function prTitle(title: string): string {
  return clip(redactEmails(title.replace(/\s+/g, ' ').trim()), TITLE_MAX_CHARS);
}

function span(dates: readonly string[]): Headline['span'] {
  const sorted = dates.filter((d) => typeof d === 'string' && d !== '').sort(cmpStr);
  return { oldest: sorted[0] ?? null, newest: sorted[sorted.length - 1] ?? null };
}

/** Key that identifies a rebased copy of a commit: same author date and message. */
const rebaseKey = (c: Pick<CommitNode, 'authoredDate' | 'message'>) => `${c.authoredDate}\u0000${c.message}`;

const isProof = (h: Hit) => h.tier === 'A' || h.tier === 'B';

export interface AnalyzeOptions {
  /** The text model (src/engine/text-model.json, decoded). Without it the estimate has no text signal. */
  textModel?: TextModel | null;
}

export function analyze(scan: ScanData, options: AnalyzeOptions = {}): Report {
  if (scan.schemaVersion !== SCAN_SCHEMA_VERSION) {
    throw new Error(`Unsupported scan schema version ${String(scan.schemaVersion)} (expected ${String(SCAN_SCHEMA_VERSION)})`);
  }
  const repo = scan.repo;
  const ref: RepoRef = { owner: repo.owner, name: repo.name };
  const commits = (scan.commits ?? []).filter(isPresent);
  const prs = (scan.prs ?? []).filter(isPresent);
  const limits = scan.limits;

  /* ---- lookups ------------------------------------------------------------------------ */

  const sampled = new Map<string, CommitNode>();
  for (const c of commits) if (!sampled.has(c.sha)) sampled.set(c.sha, c);
  const sampledByKey = new Map<string, string>();
  for (const c of commits) if (!sampledByKey.has(rebaseKey(c))) sampledByKey.set(rebaseKey(c), c.sha);

  const groups = new Map<number, PrCommitsNode>();
  for (const g of scan.prCommits ?? []) if (isPresent(g) && !groups.has(g.number)) groups.set(g.number, g);
  const ownCommits = (n: number): CommitNode[] =>
    (groups.get(n)?.commits.nodes ?? []).map((e) => e?.commit).filter(isPresent);

  const style = new Map<number, MergeStyle>();
  for (const pr of prs) style.set(pr.number, classifyMerge(pr, groups.get(pr.number)?.commits.totalCount ?? null));
  const styleOf = (n: number): MergeStyle => style.get(n) ?? 'unknown';

  /** PRs in merge order, so "the one merged first" wins every tie. */
  const byMerge = [...prs].sort((a, b) => cmpStr(a.mergedAt, b.mergedAt) || a.number - b.number);

  /** Is this PR own commit already a sampled default-branch commit (same sha, or a rebased copy)? */
  const sampledCopyOf = (pr: PullRequestNode, own: CommitNode): string | null => {
    if (sampled.has(own.sha)) return own.sha;
    if (styleOf(pr.number) === 'rebase') return sampledByKey.get(rebaseKey(own)) ?? null;
    return null;
  };

  /** Sampled commit sha -> the sampled PR it belongs to (mergeCommit or own commit). */
  const prOfCommit = new Map<string, number>();
  for (const pr of byMerge) {
    const mc = pr.mergeCommit;
    if (mc && sampled.has(mc.sha) && !prOfCommit.has(mc.sha)) prOfCommit.set(mc.sha, pr.number);
    for (const own of ownCommits(pr.number)) {
      const sha = sampledCopyOf(pr, own);
      if (sha !== null && !prOfCommit.has(sha)) prOfCommit.set(sha, pr.number);
    }
  }

  const hitCache = new Map<string, Hit[]>();
  const commitHits = (c: CommitNode): Hit[] => {
    const key = `${c.sha}\u0000${c.message}`;
    let hits = hitCache.get(key);
    if (!hits) {
      hits = detectCommit(c);
      hitCache.set(key, hits);
    }
    return hits;
  };

  /* ---- evidence ----------------------------------------------------------------------- */

  const proof: Draft[] = [];
  const unverified: Draft[] = [];
  const seen = new Set<string>();

  const add = (
    hits: readonly Hit[],
    where: { source: EvidenceSource; subject: EvidenceSubject; url: GitHubUrl; date: string | null; loc: string },
    counts: EvidenceCounts,
    squashTrace: boolean,
  ) => {
    for (const h of hits) {
      const tierC = h.tier === 'C';
      const key = `${where.source}|${where.loc}|${h.tier}|${h.tool}|${tierC ? '' : h.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item: Draft = {
        tier: h.tier,
        tool: tierC ? h.tool : h.tier === 'B' ? DECLARED_TOOL : h.tool,
        kind: h.kind,
        source: where.source,
        subject: where.subject,
        snippet: h.snippet,
        url: where.url,
        counts: tierC ? { commit: null, pr: null } : counts,
        squashTrace: tierC ? false : squashTrace,
        date: where.date,
      };
      (tierC ? unverified : proof).push(item);
    }
  };

  /** Shas (sampled commits and merge commits) that carry tier A/B evidence of their own. */
  const shaHasProof = new Set<string>();

  // 1. Sampled default-branch commits.
  for (const c of sampled.values()) {
    const hits = commitHits(c);
    if (hits.some(isProof)) shaHasProof.add(c.sha);
    add(
      hits,
      {
        source: 'commit',
        subject: { type: 'commit', sha: c.sha, title: commitTitle(c.message) },
        url: commitUrl(ref, c.sha),
        date: c.committedDate,
        loc: c.sha,
      },
      { commit: c.sha, pr: prOfCommit.get(c.sha) ?? null },
      false,
    );
  }

  // 2. Merge commits outside the sample (on the default branch, so never SquashTrace).
  const mergeCommitDone = new Set<string>();
  for (const pr of byMerge) {
    const mc = pr.mergeCommit;
    if (!mc || sampled.has(mc.sha) || mergeCommitDone.has(mc.sha)) continue;
    mergeCommitDone.add(mc.sha);
    const hits = commitHits(mc);
    if (hits.some(isProof)) shaHasProof.add(mc.sha);
    add(
      hits,
      {
        source: 'merge-commit',
        subject: { type: 'commit', sha: mc.sha, title: commitTitle(mc.message) },
        url: commitUrl(ref, mc.sha),
        date: mc.committedDate,
        loc: mc.sha,
      },
      { commit: null, pr: pr.number },
      false,
    );
  }

  /** PRs whose work on the default branch carries tier A/B evidence of its own. */
  const branchHasProof = new Set<number>();
  for (const pr of prs) {
    const mc = pr.mergeCommit;
    if (mc && shaHasProof.has(mc.sha)) branchHasProof.add(pr.number);
  }
  for (const [sha, n] of prOfCommit) if (shaHasProof.has(sha)) branchHasProof.add(n);

  // 3. PR data: author, description, own commits that are not on the sampled branch.
  for (const pr of prs) {
    const n = pr.number;
    const s = styleOf(n);
    const mc = pr.mergeCommit;
    const group = groups.get(n);
    const own = ownCommits(n);
    const credit = s === 'squash' && mc && sampled.has(mc.sha) ? mc.sha : null;
    const counts: EvidenceCounts = { commit: credit, pr: n };

    // Own commits that only exist on the PR branch (not sampled, not the merge commit itself).
    const hidden = own.filter((c) => {
      if (sampledCopyOf(pr, c) !== null) return false;
      if (mc && (c.sha === mc.sha || (s === 'rebase' && rebaseKey(c) === rebaseKey(mc)))) return false;
      return true;
    });

    const ownHasProof = own.some((c) => commitHits(c).some(isProof));
    const allOwnSeen = group !== undefined && group.commits.totalCount <= own.length;
    let trace: boolean;
    let traceOwn: boolean;
    if (s === 'unknown' || branchHasProof.has(n)) {
      trace = false;
      traceOwn = false;
    } else if (s === 'squash') {
      trace = true;
      traceOwn = true;
    } else {
      // merge / rebase: the PR's commits are on the branch; their evidence is not hidden.
      traceOwn = false;
      trace = mc !== null && allOwnSeen && !ownHasProof;
    }

    const prSubject: EvidenceSubject = { type: 'pr', number: n, title: prTitle(pr.title) };
    const prWhere = { subject: prSubject, url: prUrl(ref, n), date: pr.mergedAt, loc: String(n) };
    add(detectPrAuthor(pr.author), { ...prWhere, source: 'pr-author' }, counts, trace);
    add(detectPrDescription(pr.body), { ...prWhere, source: 'pr-description' }, counts, trace);
    for (const c of hidden) {
      add(
        commitHits(c),
        {
          source: 'pr-commit',
          subject: { ...prSubject, commitSha: c.sha },
          url: prCommitUrl(ref, n, c.sha),
          date: pr.mergedAt,
          loc: `${String(n)}/${c.sha}`,
        },
        counts,
        traceOwn,
      );
    }
  }

  /* ---- assemble ----------------------------------------------------------------------- */

  const evidence = withIds(sortNewestFirst(proof), 'ev');
  const unverifiedItems = withIds(sortNewestFirst(unverified), 'uv');
  const repoEvidence = detectConfigFiles(scan);

  const headline = (key: 'commit' | 'pr'): Headline => {
    const counted = countDeclared(evidence, key);
    const sampleSize = key === 'commit' ? commits.length : prs.length;
    return {
      declared: counted.declared,
      sampleSize,
      total: key === 'commit' ? repo.totalCommits : repo.totalMergedPrs,
      percentFloor: percentFloor(counted.declared, sampleSize),
      truncated: key === 'commit' ? limits.hit.commits : limits.hit.prs,
      span: span(key === 'commit' ? commits.map((c) => c.committedDate) : prs.map((p) => p.mergedAt)),
      byTier: counted.byTier,
      viaSquashTrace: counted.viaSquashTrace,
    };
  };

  const series = buildSeries(scan, evidence);
  const patterns = buildPatterns(scan, unverifiedItems);
  const renamed = scan.requested.toLowerCase() !== repo.nameWithOwner.toLowerCase();
  const headlines = { commits: headline('commit'), prs: headline('pr') };
  // Item scores (text model), once: "Where to look", the change point on the timeline, questions.
  const scored = scoreCommits(scan, options.textModel ?? null);
  const leads = whereToLook(scan, evidence, options.textModel ?? null, scored);
  const cp = changePoint(scored);

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    repo: {
      owner: repo.owner,
      name: repo.name,
      nameWithOwner: repo.nameWithOwner,
      url: repoUrl(ref),
      defaultBranch: repo.defaultBranch,
      renamedFrom: renamed ? scan.requested : null,
      isFork: repo.isFork,
      isArchived: repo.isArchived,
      createdAt: repo.createdAt,
      pushedAt: repo.pushedAt,
    },
    headline: headlines,
    estimate: windowEstimate(scan, { headline: headlines, repoEvidence, unverified: unverifiedItems, patterns, evidence }, options.textModel ?? null),
    leads,
    timeline: buildTimeline(scan, evidence, leads, cp),
    evidence,
    repoEvidence,
    unverified: unverifiedItems,
    tools: toolCounts(evidence, repoEvidence),
    patterns,
    series,
    questions: buildQuestions(patterns, evidence, repoEvidence, leads),
    notes: buildNotes(scan, series.prCoverage),
    source: {
      scanSchemaVersion: scan.schemaVersion,
      fetchedAt: scan.fetchedAt,
      headSha: repo.headSha,
      limits,
      depth: scan.depth ?? null,
      codeSamples: (scan.codeSamples ?? []).length,
    },
  };
}

/**
 * The estimate on the standard window only (the newest 500 commits / 200 merged PRs), so Deep and
 * Max scans give the same estimate as a standard scan. Proof counts are re-made for the window;
 * the report's own headline and proof lists still cover everything read.
 */
function windowEstimate(scan: ScanData, report: Pick<Report, 'headline' | 'repoEvidence' | 'unverified' | 'patterns' | 'evidence'>, textModel: TextModel | null): Report['estimate'] {
  const win = standardWindow(scan);
  if (win === scan) return estimate({ scan, report }, MODEL, textModel);
  const shas = new Set(win.commits.filter(isPresent).map((c) => c.sha));
  const numbers = new Set(win.prs.filter(isPresent).map((p) => p.number));
  // Proof found through a PR exists only if that PR is in the window: an older PR read by a deeper
  // scan may credit a commit inside the window (PRs are ordered by creation, commits by date).
  const inWindow = <T extends Pick<Evidence, 'counts' | 'source'>>(e: T): T | null => {
    const prIn = e.counts.pr !== null && numbers.has(e.counts.pr);
    if (e.source !== 'commit' && !prIn) return null;
    const commit = e.counts.commit !== null && shas.has(e.counts.commit) ? e.counts.commit : null;
    const pr = prIn ? e.counts.pr : null;
    return commit === null && pr === null ? null : { ...e, counts: { commit, pr } };
  };
  const evidence = report.evidence.map(inWindow).filter(isPresent);
  const unverified = report.unverified.map(inWindow).filter(isPresent);
  const head = (key: 'commit' | 'pr', h: Headline, sampleSize: number): Headline => {
    const counted = countDeclared(evidence, key);
    return { ...h, ...counted, sampleSize, percentFloor: percentFloor(counted.declared, sampleSize) };
  };
  const headline = {
    commits: head('commit', report.headline.commits, win.commits.filter(isPresent).length),
    prs: head('pr', report.headline.prs, win.prs.filter(isPresent).length),
  };
  return estimate({ scan: win, report: { ...report, headline, evidence, unverified } }, MODEL, textModel);
}

/** Newest first by date (undated last). Stable, so ties keep detection order. */
function sortNewestFirst(items: Draft[]): Draft[] {
  return [...items].sort((a, b) => {
    if (a.date === b.date) return 0;
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return cmpStr(b.date, a.date);
  });
}

function withIds(items: Draft[], prefix: string): Evidence[] {
  return items.map((e, i) => ({ id: `${prefix}-${String(i + 1)}`, ...e }));
}

/** Per-tool counts over proof only (tier A/B), plus repo config files. */
function toolCounts(evidence: readonly Evidence[], repoEvidence: readonly Evidence[]): ToolCount[] {
  const rows = new Map<string, { tier: 'A' | 'B'; commits: Set<string>; prs: Set<number>; files: number }>();
  const row = (tool: string, tier: 'A' | 'B') => {
    let r = rows.get(tool);
    if (!r) {
      r = { tier, commits: new Set(), prs: new Set(), files: 0 };
      rows.set(tool, r);
    }
    return r;
  };
  for (const e of evidence) {
    if (e.tier === 'C') continue;
    const r = row(e.tool, e.tier);
    if (e.counts.commit !== null) r.commits.add(e.counts.commit);
    if (e.counts.pr !== null) r.prs.add(e.counts.pr);
  }
  for (const e of repoEvidence) {
    if (e.tier === 'C') continue;
    row(e.tool, e.tier).files++;
  }
  return [...rows.entries()]
    .map(([tool, r]) => ({ tool, tier: r.tier, commits: r.commits.size, prs: r.prs.size, files: r.files }))
    .sort((a, b) => b.commits + b.prs - (a.commits + a.prs) || b.files - a.files || cmpStr(a.tool, b.tool));
}
