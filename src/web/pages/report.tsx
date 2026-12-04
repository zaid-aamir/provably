import { useEffect, useState } from 'preact/hooks';
import { analyze as engineAnalyze } from '../../engine';
import { formatRepo, repoKey, type RepoRef } from '../../engine/repo';
import { repoUrl } from '../../engine/github-urls';
import type { CacheStatus, Report } from '../../engine/types';
import type { FriendlyError } from '../report/errors';
import { fetchScan, runAnalyze, type AnalyzeFn, type FetchLike } from '../report/load';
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

/** Report page: GET /api/scan, then analyze(scan) here in the browser. */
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

  return (
    <section class="report-page" aria-busy={state.phase === 'fetching' || state.phase === 'analysing'}>
      <h1>{heading}</h1>
      {(state.phase === 'fetching' || state.phase === 'analysing') && <Loading repo={repo} phase={state.phase} />}
      {state.phase === 'error' && (
        <ErrorPanel repo={repo} error={state.error} detail={state.detail} onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {state.phase === 'ready' && <ReportView report={state.report} requested={repo} cache={state.cache} origin={origin} />}
    </section>
  );
}

function Loading({ repo, phase }: { repo: RepoRef; phase: 'fetching' | 'analysing' }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="loading">
      <p role="status">
        {phase === 'fetching'
          ? `Reading ${formatRepo(repo)} from GitHub…`
          : 'Data received. Working out the report in your browser…'}
      </p>
      <div class="progress" aria-hidden="true">
        <div class="progress-bar" />
      </div>
      <p class="muted">
        A first scan usually takes 10 to 30 seconds; big repos can take longer. After that, results are saved for a
        while, so the next visit is quick.
      </p>
      {seconds >= 3 && <p class="muted elapsed">{seconds} seconds so far.</p>}
    </div>
  );
}

function ErrorPanel({
  repo,
  error,
  detail,
  onRetry,
}: {
  repo: RepoRef;
  error: FriendlyError;
  detail?: string;
  onRetry: () => void;
}) {
  return (
    <div class="error-panel" role="alert" data-code={error.code}>
      <h2>{error.title}</h2>
      <p>{error.message}</p>
      <div class="error-actions">
        {error.retry && (
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        )}
        <a class="button secondary" href="/">
          Check another repo
        </a>
        {error.code !== 'invalid_input' && (
          <a href={repoUrl(repo)} rel="noopener noreferrer">
            Open {formatRepo(repo)} on GitHub
          </a>
        )}
      </div>
      {detail && (
        <details>
          <summary>Technical details</summary>
          <p>
            <code>{detail}</code>
          </p>
        </details>
      )}
    </div>
  );
}
