import { useCallback, useEffect, useState } from 'preact/hooks';
import { formatRepo, repoKey, type RepoRef } from '../../engine/repo';
import type { CacheStatus, Report } from '../../engine/types';
import { ErrorState } from '../report/error-state';
import { friendlyError, type FriendlyError } from '../report/errors';
import type { DeeperProgress } from '../report/deeper';
import { fetchScan, runAnalyze, type AnalyzeFn, type FetchLike } from '../report/load';
import { LoadingScreen } from '../report/loading-screen';
import { loadEngine } from '../report/text-model';
import { PageHead } from '../report/page-head';
import { ReportView } from '../report/report-view';
import { loadSettings, saveSettings, settingsFromSearch, settingsQuery, type ScanSettings } from '../scan-settings';
import { ScanSettingsControl } from '../ui/scan-settings';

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
  | { phase: 'fetching'; progress?: string | null }
  | { phase: 'analysing' }
  | { phase: 'error'; error: FriendlyError; detail?: string }
  | { phase: 'ready'; report: Report; cache: CacheStatus | null };

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

function progressText(p: DeeperProgress): string {
  return p.kind === 'code' ? 'Reading code samples…' : `Reading older history… ${String(p.done)} of ${String(p.total)}`;
}

/** Let the browser paint the "working out the report" message before analyze() runs. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Report page: GET /api/scan, then analyze(scan) here in the browser.
 * The root element says where it is: aria-busy while loading, and data-state
 * "loading" | "error" | "ready" for the stylesheet and the screenshot tool.
 */
export function ReportPage({ repo, analyze, fetchImpl = defaultFetch, origin }: ReportPageProps) {
  const [state, setState] = useState<State>({ phase: 'fetching' });
  const [attempt, setAttempt] = useState(0);
  const [settings, setSettings] = useState<ScanSettings>(() => settingsFromSearch(location.search, loadSettings()));
  const key = repoKey(repo);

  /** A new choice in "Scan settings": remember it, put it in the address, scan again. */
  const changeSettings = useCallback((s: ScanSettings) => {
    setSettings(s);
    saveSettings(s);
    try {
      history.replaceState(history.state, '', `${location.pathname}${settingsQuery(s)}${location.hash}`);
    } catch {
      // The address could not be changed: the scan still runs with the new settings.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setState({ phase: 'fetching' });
    // The engine and its text model download while the scan is fetched (only when the real engine is used).
    const engine = analyze ? Promise.resolve(null) : loadEngine();
    void (async () => {
      try {
        const res = await fetchScan(repo, fetchImpl, controller.signal);
        if (cancelled) return;
        if (!res.ok) {
          setState({ phase: 'error', error: res.error });
          return;
        }
        // Deeper scans and the code check load their code only when asked for.
        const scan =
          settings.depth === 'standard' && !settings.code
            ? res.scan
            : await (await import('../report/deeper')).deepen(res.scan, settings, fetchImpl, controller.signal, (p) => {
                if (!cancelled) setState({ phase: 'fetching', progress: progressText(p) });
              });
        if (cancelled) return;
        setState({ phase: 'analysing' });
        await nextFrame();
        if (cancelled) return;
        const loaded = await engine;
        if (cancelled) return;
        const run: AnalyzeFn | null = analyze ?? (loaded ? (s) => loaded.analyze(s, { textModel: loaded.textModel }) : null);
        if (!run) {
          setState({ phase: 'error', error: friendlyError('network', formatRepo(repo)), detail: 'engine did not load' });
          return;
        }
        const out = runAnalyze(scan, run, repo);
        if (cancelled) return;
        // A new scan (not from the cache): send its anonymous summary, once (src/web/report/send-record.ts).
        if (out.ok && res.cache === 'miss') void import('../report/send-record').then((m) => m.sendRecord(out.report, settings.depth, fetchImpl));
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
  }, [key, attempt, analyze, fetchImpl, settings.depth, settings.code]);

  const loading = state.phase === 'fetching' || state.phase === 'analysing';
  const control = <ScanSettingsControl value={settings} onChange={changeSettings} idBase="report-settings" />;

  // Every state has the page head (the way back and the one <h1>, "owner/name"): this file
  // draws it while loading and for errors; the finished report draws its own (ReportView).
  return (
    <section class="report-page page-frame" aria-busy={loading} data-state={loading ? 'loading' : state.phase}>
      {(state.phase === 'fetching' || state.phase === 'analysing') && (
        <>
          <PageHead owner={repo.owner} name={repo.name} sub="Scanning now. This takes 10 to 30 seconds the first time." />
          {control}
          <LoadingScreen repo={repo} phase={state.phase} progress={state.phase === 'fetching' ? (state.progress ?? null) : null} />
        </>
      )}
      {state.phase === 'error' && (
        <>
          <PageHead owner={repo.owner} name={repo.name} />
          {control}
          <ErrorState repo={repo} error={state.error} detail={state.detail} onRetry={() => setAttempt((n) => n + 1)} />
        </>
      )}
      {state.phase === 'ready' && (
        <ReportView report={state.report} requested={repo} cache={state.cache} origin={origin} settingsControl={control} />
      )}
    </section>
  );
}
