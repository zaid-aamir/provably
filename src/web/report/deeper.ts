/**
 * Deeper scans in the browser: after the normal scan (part 0), ask for history parts one after
 * another (GET /api/scan/more), merging each, then, if the code check is on, fetch the sampled
 * diffs (GET /api/code) and keep only their style measurements. Each request is a separate
 * Pages Function call inside the 40-GitHub-call budget. Stops early, keeping what arrived, when
 * the server says the token is low or this visitor ran too many deeper scans.
 */
import { diffMetrics, pickCodeSamples, splitDiffs } from '../../engine/code-style';
import { mergePart, partReadsPrs } from '../../engine/depth';
import { isWork } from '../../engine/estimate';
import { codeCheckAvailable } from '../../engine/model';
import { CODE_CAPS, MORE_PARAMS, NO_PRS, SCAN_DEPTHS, type CodeSample, type ScanData, type ScanDepthInfo, type ScanPart } from '../../engine/types';
import type { ScanSettings } from '../scan-settings';
import type { FetchLike } from './load';

export type DeeperProgress = { kind: 'history'; done: number; total: number } | { kind: 'code' };

type Stop = ScanDepthInfo['stopped'];

async function stopReason(res: Response): Promise<Stop> {
  try {
    const body = (await res.json()) as { error?: { code?: string } };
    if (body.error?.code === 'token_low' || body.error?.code === 'github_rate_limited') return 'token_low';
    if (body.error?.code === 'rate_limited') return 'rate_limited';
  } catch {
    // not JSON
  }
  return 'error';
}

function looksLikePart(v: unknown): v is ScanPart {
  const p = v as Partial<ScanPart> | null;
  return !!p && Array.isArray(p.commits) && Array.isArray(p.prs) && Array.isArray(p.prCommits) && typeof p.commitsMore === 'boolean';
}

/** The scan with older history and code samples added, as the settings ask. Never throws except on abort. */
export async function deepen(
  scan: ScanData,
  settings: ScanSettings,
  fetchImpl: FetchLike,
  signal: AbortSignal,
  onProgress: (p: DeeperProgress) => void,
): Promise<ScanData> {
  const code = settings.code && codeCheckAvailable();
  if (settings.depth === 'standard' && !code) return scan;
  const depth = settings.depth;
  const want = SCAN_DEPTHS[depth].parts;
  const info: ScanDepthInfo = {
    name: depth,
    partsWanted: want,
    partsDone: 1,
    stopped: null,
    points: null,
    base: { commits: scan.commits.length, prs: scan.prs.length },
  };
  const repo = scan.repo.nameWithOwner;
  const head = scan.repo.headSha;
  let s = scan;
  let commitsMore = scan.limits.hit.commits;
  let prsCursor: string | null = scan.prsCursor ?? null;

  for (let part = 1; part < want && head; part++) {
    const readPrs = prsCursor !== null && partReadsPrs(depth, part);
    if (!commitsMore && !readPrs) break;
    onProgress({ kind: 'history', done: part, total: want - 1 });
    const q = new URLSearchParams({
      [MORE_PARAMS.repo]: repo,
      [MORE_PARAMS.head]: head,
      [MORE_PARAMS.branch]: scan.repo.defaultBranch ?? 'main',
      [MORE_PARAMS.part]: String(part),
      [MORE_PARAMS.prs]: readPrs && prsCursor !== null ? prsCursor : NO_PRS,
    });
    let res: Response;
    try {
      res = await fetchImpl(`/api/scan/more?${q.toString()}`, { headers: { Accept: 'application/json' }, signal });
    } catch (e) {
      if (signal.aborted) throw e;
      info.stopped = 'error';
      break;
    }
    if (!res.ok) {
      info.stopped = await stopReason(res);
      break;
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch (e) {
      if (signal.aborted) throw e;
      body = null;
    }
    if (!looksLikePart(body)) {
      info.stopped = 'error';
      break;
    }
    s = mergePart(s, body);
    info.partsDone++;
    info.points = (info.points ?? 0) + (body.points ?? body.calls); // calls when points are unknown (about 1 point per 4 calls)
    commitsMore = body.commitsMore;
    if (readPrs) prsCursor = body.prsCursor;
  }

  let codeSamples: CodeSample[] | null = null;
  if (code && head) {
    onProgress({ kind: 'code' });
    const picks = pickCodeSamples(
      s.commits.filter(isWork).map((c) => ({ sha: c.sha, date: c.authoredDate })),
      CODE_CAPS.samples,
    );
    const q = new URLSearchParams({ [MORE_PARAMS.repo]: repo, [MORE_PARAMS.head]: head, [MORE_PARAMS.shas]: picks.map((c) => c.sha).join(',') });
    try {
      const res = await fetchImpl(`/api/code?${q.toString()}`, { signal });
      if (res.ok) {
        const diffs = splitDiffs(await res.text());
        codeSamples = [];
        for (const c of picks) {
          const d = diffs.get(c.sha);
          const m = d === undefined ? null : diffMetrics(d);
          if (m) codeSamples.push({ sha: c.sha, date: c.date, ...m });
        }
      } else if (info.stopped === null) {
        info.stopped = await stopReason(res);
      }
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }

  return {
    ...s,
    depth: info,
    codeSamples,
    limits: { ...s.limits, caps: { ...s.limits.caps, commits: s.commits.length, prs: s.prs.length } },
  };
}
