/**
 * The anonymous summary of a NEW scan (round 2, step 3): what the report page posts to /api/record
 * after a cache miss, so real scans can improve the model later. Compact on purpose (~2-4 KB):
 * repo, HEAD sha, depth, date, proof counts and shares, the estimate's inputs (raw signals,
 * including the item-score summaries) and the likelihood. No raw commits, messages, names or
 * emails, and nothing about the visitor. Pure; type-only imports, so it adds almost nothing to
 * the main bundle.
 */
import type { Report } from './types';

/** Bump when the shape changes (scripts/records-export.ts keeps it per row). */
export const RECORD_VERSION = 1;

export interface ScanRecord {
  v: number;
  repo: string;
  head: string;
  /** "standard", "deep" or "max" (the history the proof lists read; the estimate always reads the latest 500/200). */
  depth: string;
  /** Day of the scan, YYYY-MM-DD. */
  date: string;
  proof: {
    commits: { declared: number; sample: number; total: number | null };
    prs: { declared: number; sample: number; total: number | null };
    /** Items with tier A proof, items with tier B only (commits + PRs). */
    tierA: number;
    tierB: number;
    hidden: number;
    configFiles: number;
    unverified: number;
    tools: Record<string, number>;
  };
  estimate: {
    likelihood: number;
    basis: string;
    modelVersion: number;
    thin: boolean;
    reasons: string[];
    measured: { commits: number; prs: number; authors: number };
    signals: Record<string, number | null>;
  };
  repoFacts: { createdAt: string; isFork: boolean; codeSamples: number };
}

/** Null when the report has no HEAD sha (nothing to dedupe by). */
export function buildRecord(report: Report, depth: string): ScanRecord | null {
  const head = report.source.headSha;
  if (!head) return null;
  const { commits, prs } = report.headline;
  const ab = report.evidence.reduce(
    (acc, e) => {
      if (e.tier === 'A') acc.a += 1;
      else if (e.tier === 'B') acc.b += 1;
      return acc;
    },
    { a: 0, b: 0 },
  );
  const tools: Record<string, number> = {};
  for (const t of report.tools.slice(0, 20)) tools[t.tool] = t.commits + t.prs;
  const e = report.estimate;
  return {
    v: RECORD_VERSION,
    repo: report.repo.nameWithOwner.toLowerCase(),
    head,
    depth,
    date: report.source.fetchedAt.slice(0, 10),
    proof: {
      commits: { declared: commits.declared, sample: commits.sampleSize, total: commits.total },
      prs: { declared: prs.declared, sample: prs.sampleSize, total: prs.total },
      tierA: ab.a,
      tierB: ab.b,
      hidden: report.evidence.filter((x) => x.squashTrace).length,
      configFiles: report.repoEvidence.length,
      unverified: report.unverified.length,
      tools,
    },
    estimate: {
      likelihood: e.percent,
      basis: e.basis,
      modelVersion: e.model.version,
      thin: (e.thin ?? null) !== null,
      reasons: e.reasons.map((r) => `${r.direction === 'up' ? '+' : '-'}${r.id}`),
      measured: e.measured ?? { commits: 0, prs: 0, authors: 0 },
      signals: { ...(e.signals ?? {}) } as Record<string, number | null>,
    },
    repoFacts: { createdAt: report.repo.createdAt, isFork: report.repo.isFork, codeSamples: report.source.codeSamples ?? 0 },
  };
}
