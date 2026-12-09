/**
 * Deeper scans in the browser: which history parts to ask for, and merging each part into the
 * scan (pure; the scan is copied, never changed in place).
 */
import { MORE_CAPS, SCAN_CAPS, SCAN_DEPTHS, type ScanData, type ScanDepth, type ScanPart } from './types';

export function isScanDepth(v: unknown): v is ScanDepth {
  return v === 'standard' || v === 'deep' || v === 'max';
}

/** PRs read by part 0 and by each further part. */
const PRS_PER_PART = MORE_CAPS.prPages * SCAN_CAPS.pageSize;

/** Does part `part` (1-based after the normal scan) read PRs for this depth? */
export function partReadsPrs(depth: ScanDepth, part: number): boolean {
  return SCAN_CAPS.prs + (part - 1) * PRS_PER_PART < SCAN_DEPTHS[depth].prs;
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
