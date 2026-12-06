import { useEffect, useState } from 'preact/hooks';
import { analyze as engineAnalyze } from '../../engine';
import { formatRepo, repoKey, type RepoRef } from '../../engine/repo';
import type { CacheStatus, Report } from '../../engine/types';
import { ErrorState } from '../report/error-state';
import type { FriendlyError } from '../report/errors';
import { fetchScan, runAnalyze, type AnalyzeFn, type FetchLike } from '../report/load';
import { LoadingScreen } from '../report/loading-screen';
import { ReportView } from '../report/report-view';

export interface ReportPageProps {
  repo: RepoRef;
  /** Injected in tests (a fixture Report); defaults to the engine's analyze(). */
  analyze?: AnalyzeFn;
  /** Injected in tests; defaults to window.fetch. */
  fetchImpl?: FetchLike;
  /** Site origin for share links; defaults to location.origin. */
  origin?: string;
}

type State =
  | { phase: 'fetching' }
  | { phase: 'analysing' }
  | { phase: 'error'; error: FriendlyError; detail?: string }
  | { phase: 'ready'; report: Report; cache: CacheStatus | null };

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

/** Let the browser paint the "working out the report" message before analyze() runs. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Report page: GET /api/scan, then analyze(scan) here in the browser.
 * The root element says where it is: aria-busy while loading, and data-state
 * "loading" | "error" | "ready" for the stylesheet and the screenshot tool.
 */
export function ReportPage({ repo, analyze = engineAnalyze, fetchImpl = defaultFetch, origin }: ReportPageProps) {
  const [state, setState] = useState<State>({ phase: 'fetching' });
  const [attempt, setAttempt] = useState(0);
  const key = repoKey(repo);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setState({ phase: 'fetching' });
    void (async () => {
      try {
        const res = await fetchScan(repo, fetchImpl, controller.signal);
        if (cancelled) return;
        if (!res.ok) {
          setState({ phase: 'error', error: res.error });
          return;
        }
        setState({ phase: 'analysing' });
        await nextFrame();
        if (cancelled) return;
        const out = runAnalyze(res.scan, analyze, repo);
        if (cancelled) return;
        setState(
          out.ok
            ? { phase: 'ready', report: out.report, cache: res.cache }
            : { phase: 'error', error: out.error, detail: out.detail },
        );
      } catch {
        // Only an abort reaches here (fetchScan turns everything else into a FriendlyError).
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // `repo` is represented by `key`; re-run on retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, analyze, fetchImpl]);

  const heading = state.phase === 'ready' ? state.report.repo.nameWithOwner : formatRepo(repo);
  const loading = state.phase === 'fetching' || state.phase === 'analysing';

  return (
    <section class="report-page" aria-busy={loading} data-state={loading ? 'loading' : state.phase}>
      <a class="back-link" href="/">
        <span aria-hidden="true">←</span> New search
      </a>
      <h1>{heading}</h1>
      {(state.phase === 'fetching' || state.phase === 'analysing') && <LoadingScreen repo={repo} phase={state.phase} />}
      {state.phase === 'error' && (
        <ErrorState repo={repo} error={state.error} detail={state.detail} onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {state.phase === 'ready' && <ReportView report={state.report} requested={repo} cache={state.cache} origin={origin} />}
    </section>
  );
}
