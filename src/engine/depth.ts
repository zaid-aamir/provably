/**
 * Deeper scans in the browser: which history parts to ask for, and merging each part into the
 * scan (pure; the scan is copied, never changed in place).
 */
import { MORE_CAPS, SCAN_CAPS, SCAN_DEPTHS, type ScanData, type ScanDepth, type ScanDepthInfo, type ScanPart } from './types';

export function isScanDepth(v: unknown): v is ScanDepth {
  return v === 'standard' || v === 'deep' || v === 'max';
}

/** PRs read by part 0 and by each further part. */
const PRS_PER_PART = MORE_CAPS.prPages * SCAN_CAPS.pageSize;

/** Does part `part` (1-based after the normal scan) read PRs for this depth? */
export function partReadsPrs(depth: ScanDepth, part: number): boolean {
  return SCAN_CAPS.prs + (part - 1) * PRS_PER_PART < SCAN_DEPTHS[depth].prs;
}

/**
 * The standard scan's part of a (possibly deeper) scan: the newest SCAN_CAPS commits and merged
 * PRs, exactly what part 0 read. The AI estimate scores only this window at every depth, so a
 * deeper scan never changes the estimate (the model was trained on standard scans); older history
 * feeds the proof lists. Parts are appended oldest-last by mergePart, so the window is a prefix.
 */
export function standardWindow(scan: ScanData): ScanData {
  const base = scan.depth?.base;
  const nc = base?.commits ?? SCAN_CAPS.commits;
  const np = base?.prs ?? SCAN_CAPS.prs;
  if (scan.commits.length <= nc && scan.prs.length <= np) return scan;
  const commits = scan.commits.slice(0, nc);
  const prs = scan.prs.slice(0, np);
  const numbers = new Set(prs.map((p) => p.number));
  return {
    ...scan,
    commits,
    prs,
    prCommits: scan.prCommits.filter((g) => g && numbers.has(g.number)),
    limits: {
      ...scan.limits,
      caps: { ...scan.limits.caps, commits: commits.length, prs: prs.length },
      hit: { ...scan.limits.hit, commits: scan.limits.hit.commits || scan.commits.length > nc, prs: scan.limits.hit.prs || scan.prs.length > np },
    },
  };
}

/** Merge one history part into a scan. Duplicates (by sha / PR number) are dropped. */
export function mergePart(scan: ScanData, part: ScanPart): ScanData {
  const shas = new Set(scan.commits.map((c) => c.sha));
  const prNumbers = new Set(scan.prs.map((p) => p.number));
  const prCommitNumbers = new Set(scan.prCommits.map((p) => p.number));
  const commits = [...scan.commits, ...part.commits.filter((c) => c && !shas.has(c.sha))];
  const prs = [...scan.prs, ...part.prs.filter((p) => p && !prNumbers.has(p.number))];
  const prCommits = [...scan.prCommits, ...part.prCommits.filter((p) => p && !prCommitNumbers.has(p.number))];
  return {
    ...scan,
    commits,
    prs,
    prCommits,
    limits: {
      ...scan.limits,
      caps: { ...scan.limits.caps, commits: commits.length, prs: prs.length },
      hit: {
        ...scan.limits.hit,
        commits: part.commitsMore,
        prs: part.prs.length > 0 ? part.prsCursor !== null : scan.limits.hit.prs,
      },
      githubCalls: scan.limits.githubCalls + part.calls,
    },
  };
}

const n = (x: number) => String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * "Deep scan: 2,000 commits, 600 pull requests, 12 code samples." for the report, or null for a
 * standard scan without the code check.
 */
export function depthLine(report: { source: { depth?: ScanDepthInfo | null; codeSamples?: number; limits: { caps: { commits: number; prs: number } } } }): string | null {
  const d = report.source.depth;
  const code = report.source.codeSamples ?? 0;
  if (!d && code === 0) return null;
  const name = d ? SCAN_DEPTHS[d.name].label : 'Standard';
  const parts = [`${n(report.source.limits.caps.commits)} commits`, `${n(report.source.limits.caps.prs)} pull requests`];
  if (code > 0) parts.push(`${String(code)} code sample${code === 1 ? '' : 's'}`);
  return `${name} scan: ${parts.join(', ')}.`;
}

/** One line when a deeper scan stopped early, or null. */
export function depthStoppedLine(d: ScanDepthInfo | null | undefined): string | null {
  if (!d || d.stopped === null) return null;
  if (d.stopped === 'token_low') return "Our GitHub allowance is running low, so this report uses the standard scan's history instead of a deeper one.";
  if (d.stopped === 'rate_limited') return 'You have run several deeper scans in the last few minutes, so this report uses what was read so far.';
  return 'GitHub did not answer for some older history, so this report uses what was read so far.';
}
