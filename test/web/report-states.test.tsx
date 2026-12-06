/**
 * The report page before there is a report: loading, every error, retrying.
 * The finished report is covered in report-summary.test.tsx and report-tabs.test.tsx.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { API_ERROR_STATUS, type ApiErrorCode, type Report, type ScanData } from '../../src/engine/types';
import { App } from '../../src/web/app';
import { ReportPage } from '../../src/web/pages/report';
import { ALL_API_ERROR_CODES, friendlyError } from '../../src/web/report/errors';
import { ELAPSED_AFTER_SECONDS, SCAN_STEPS, STEP_AT_MS } from '../../src/web/report/loading-screen';
import { EXAMPLE_REPOS } from '../../src/web/site';
import { FORBIDDEN_WORDING, ORIGIN, REPO, fetchReturning, jsonResponse, renderReady, reportReady, sampleReport, sampleScan } from './helpers';

function renderError(code: string, status: number, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const fetchImpl = fetchReturning(() =>
    jsonResponse({ error: { code, message: 'server text', ...extra } }, status, headers),
  );
  const analyze = vi.fn((_scan: ScanData): Report => {
    throw new Error('should not run');
  });
  const utils = render(<ReportPage repo={REPO} analyze={analyze} fetchImpl={fetchImpl} origin={ORIGIN} />);
  return { ...utils, fetchImpl, analyze };
}

/** The page's root element: it says which state the page is in. */
const page = () => document.querySelector('section.report-page')!;

/** A scan that never comes back: the page stays in its loading state. */
const neverAnswers = () => fetchReturning(() => new Promise<Response>(() => {}));

/** The scanning screen's live region, and the step it marks as the current one. */
const status = () => screen.getByRole('status');
const currentStep = () => document.querySelector<HTMLElement>('.stepper [aria-current="step"]')!;

/** Every state has exactly one page heading, and it is the repo's name. */
function expectOneHeading(name = 'example-org/widget') {
  expect(screen.getByRole('heading', { level: 1, name })).toBeInTheDocument();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
}

function expectBackLink() {
  const back = screen.getByRole('link', { name: 'New search' });
  expect(back).toHaveAttribute('href', '/');
  expect(back).toHaveClass('back-link');
  // It comes before the page heading.
  expect(back.compareDocumentPosition(screen.getByRole('heading', { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('ReportPage: loading', () => {
  it('shows a loading state while the scan runs, with the repo name as heading', () => {
    const fetchImpl = neverAnswers();
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={() => sampleReport()} />);
    expectOneHeading();
    expect(screen.getByText('Scanning now. This takes 10 to 30 seconds the first time.')).toBeInTheDocument();
    expect(status()).toHaveTextContent('Step 1 of 4: Reading commits…');
    expect(screen.getByText(/A first scan usually takes 10 to 30 seconds/)).toBeInTheDocument();
    expect(fetchImpl.calls).toEqual(['/api/scan?repo=example-org%2Fwidget']);
  });

  it('marks the page as busy and loading, with a way back to the search', () => {
    render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    expect(page()).toHaveAttribute('aria-busy', 'true');
    expect(page()).toHaveAttribute('data-state', 'loading');
    expect(page()).toHaveClass('page-frame');
    expectBackLink();
    expect(document.querySelector('.loading')).toHaveClass('on-slate');
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the four steps as an ordered list, with the first one current', () => {
    render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.stepper__label')?.textContent)).toEqual([
      'Reading commits…',
      'Checking pull requests…',
      'Looking for hidden AI credits (SquashTrace)…',
      'Building your report',
    ]);
    expect(SCAN_STEPS.map((s) => s.label)).toEqual(items.map((li) => li.querySelector('.stepper__label')?.textContent));
    // Only the current step is marked, and only it shows its line of detail.
    expect(items.map((li) => li.getAttribute('aria-current'))).toEqual(['step', null, null, null]);
    expect(items[0]).toHaveTextContent('The latest 500 commits.');
    expect(items[1]).not.toHaveTextContent('The latest 200 merged pull requests.');
    expect(list).not.toHaveTextContent('Done');
    // The drawing of each step is decoration.
    for (const li of items) expect(li.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('has one polite status region, without the seconds counter in it', async () => {
    vi.useFakeTimers();
    try {
      render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
      expect(screen.getAllByRole('status')).toHaveLength(1);
      // role="status" is polite by itself; nothing makes it interrupt.
      expect(status()).not.toHaveAttribute('aria-live', 'assertive');
      await act(() => {
        vi.advanceTimersByTime(30_000);
      });
      // Thirty seconds on, the region has changed twice (steps 2 and 3), not thirty times.
      expect(status().textContent).toBe('Step 3 of 4: Looking for hidden AI credits (SquashTrace)…');
      expect(status()).not.toHaveTextContent('seconds so far');
      expect(screen.getByText('30 seconds so far.').closest('[role="status"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves through the first three steps on a calm clock, then waits on step 3', async () => {
    vi.useFakeTimers();
    try {
      render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
      const [toStep2, toStep3] = STEP_AT_MS;
      expect(status()).toHaveTextContent('Step 1 of 4: Reading commits…');

      await act(() => {
        vi.advanceTimersByTime(toStep2 - 1);
      });
      expect(status()).toHaveTextContent('Step 1 of 4: Reading commits…');
      await act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(status()).toHaveTextContent('Step 2 of 4: Checking pull requests…');
      expect(currentStep()).toHaveTextContent('Checking pull requests…');
      expect(currentStep()).toHaveTextContent('The latest 200 merged pull requests.');
      // The step before it is finished and says so.
      expect(document.querySelectorAll('.stepper .is-done')).toHaveLength(1);
      expect(document.querySelector('.stepper .is-done')).toHaveTextContent('Reading commits…Done');

      await act(() => {
        vi.advanceTimersByTime(toStep3 - toStep2);
      });
      expect(status()).toHaveTextContent('Step 3 of 4: Looking for hidden AI credits (SquashTrace)…');
      expect(currentStep()).toHaveTextContent('Credits that squash merges dropped from the main branch.');
      expect(document.querySelectorAll('.stepper .is-done')).toHaveLength(2);

      // The browser cannot know when the scan ends: it never claims step 4 while still waiting.
      await act(() => {
        vi.advanceTimersByTime(120_000);
      });
      expect(status()).toHaveTextContent('Step 3 of 4: Looking for hidden AI credits (SquashTrace)…');
      expect(document.querySelectorAll('.stepper [aria-current="step"]')).toHaveLength(1);
      expect(page()).toHaveAttribute('data-state', 'loading');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says "Building your report" (step 4) while the browser works out the report', async () => {
    // analyze() runs during the "analysing" phase, so it can look at the page at that moment.
    let statusText: string | null | undefined;
    let currentText: string | null | undefined;
    let doneSteps = -1;
    const analyze = vi.fn((_scan: ScanData): Report => {
      statusText = document.querySelector('[role="status"]')?.textContent;
      currentText = document.querySelector('.stepper [aria-current="step"]')?.textContent;
      doneSteps = document.querySelectorAll('.stepper .is-done').length;
      return sampleReport();
    });
    render(<ReportPage repo={REPO} fetchImpl={fetchReturning(() => jsonResponse(sampleScan()))} analyze={analyze} origin={ORIGIN} />);
    await reportReady();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(statusText).toBe('Step 4 of 4: Building your report');
    expect(currentText).toBe('Building your reportWorking it out in your browser.');
    expect(doneSteps).toBe(3);
  });

  it('reassures the visitor: read-only, no account, and the tab can be left open', () => {
    render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    const card = document.querySelector<HTMLElement>('.loading')!;
    expect(card).toHaveTextContent(
      "Provably only reads what GitHub already shows to everyone. Nothing in the repo is changed, and you don't need an account.",
    );
    expect(card).toHaveTextContent('You can leave this tab open. The report appears here when it is ready.');
    expect(card).toHaveTextContent(
      'A first scan usually takes 10 to 30 seconds; big repos can take longer. After that, results are saved for a while, so the next visit is quick.',
    );
  });

  it('says how long it has been once the scan has taken ten seconds', async () => {
    vi.useFakeTimers();
    try {
      render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
      expect(ELAPSED_AFTER_SECONDS).toBe(10);
      expect(screen.queryByText(/seconds so far/)).toBeNull();
      await act(() => {
        vi.advanceTimersByTime(9000);
      });
      expect(screen.queryByText(/seconds so far/)).toBeNull();
      await act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByText('10 seconds so far.')).toBeInTheDocument();
      await act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByText('13 seconds so far.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops its clocks when it leaves the page', () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
      // Two step timers and the seconds counter.
      expect(vi.getTimerCount()).toBeGreaterThanOrEqual(3);
      // Preact runs effect clean-ups after the next paint, so let it flush.
      void act(() => {
        unmount();
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows placeholders in the shape of the report, hidden from screen readers', () => {
    render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    const skeleton = document.querySelector('.skeleton')!;
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(skeleton.querySelectorAll('.skeleton__tabs > *')).toHaveLength(4);
    expect(skeleton.querySelectorAll('.skeleton__panel')).toHaveLength(1);
    expect(skeleton.querySelectorAll('.skeleton__row').length).toBeGreaterThanOrEqual(3);
    // It comes after the card, and has nothing a keyboard could land on.
    expect(document.querySelector('.loading')!.compareDocumentPosition(skeleton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(skeleton.querySelector('a, button, input, [tabindex]')).toBeNull();
  });

  it('uses no inline style strings (the Content-Security-Policy forbids them)', () => {
    render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    expect(document.querySelector('style')).toBeNull();
    for (const el of Array.from(page().querySelectorAll('[style]'))) {
      // Only custom properties set through the DOM are allowed.
      expect(el.getAttribute('style')).toMatch(/^(\s*--[\w-]+:[^;]*;?)*\s*$/);
    }
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ReportPage repo={REPO} fetchImpl={neverAnswers()} />);
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('ReportPage: back link', () => {
  it('goes back to the search inside the app, without loading a new page', async () => {
    history.replaceState(null, '', '/example-org/widget');
    render(<App />);
    expect(document.querySelector('.report-page')).not.toBeNull();
    // (The router handles the click itself, so jsdom is never asked to load "/".)
    expect(fireEvent.click(screen.getByRole('link', { name: 'New search' }))).toBe(false);
    expect(location.pathname).toBe('/');
    await waitFor(() => expect(document.querySelector('.report-page')).toBeNull());
  });
});

describe('ReportPage: ready', () => {
  it('marks the page as ready and no longer busy, with the back link still there', async () => {
    renderReady();
    await reportReady();
    expect(page()).toHaveAttribute('aria-busy', 'false');
    expect(page()).toHaveAttribute('data-state', 'ready');
    expectBackLink();
    // The finished report draws the page head itself: still one heading, the repo's name.
    expectOneHeading();
    expect(document.querySelector('.loading')).toBeNull();
    expect(document.querySelector('.skeleton')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ReportPage: errors', () => {
  it.each(ALL_API_ERROR_CODES)('maps %s to friendly text', async (code) => {
    const { analyze } = renderError(code, API_ERROR_STATUS[code]);
    const alert = await screen.findByRole('alert');
    const expected = friendlyError(code, 'example-org/widget');
    expect(alert).toHaveAttribute('data-code', code);
    expect(alert).toHaveTextContent(expected.title);
    expect(alert).not.toHaveTextContent('server text');
    expect(document.body.textContent).not.toMatch(FORBIDDEN_WORDING);
    expect(analyze).not.toHaveBeenCalled();
    expectOneHeading();
    // The card's own title comes under the page heading, as a second-level heading.
    expect(within(alert).getByRole('heading', { level: 2, name: expected.title })).toBeInTheDocument();
    expect(alert).toHaveTextContent(expected.message);
    expect(alert).toHaveClass('state');
  });

  it('gives every API error code its own wording', () => {
    for (const code of ALL_API_ERROR_CODES) {
      const f = friendlyError(code, 'a/b');
      expect(f.code).toBe(code);
      expect(f.title.length).toBeGreaterThan(5);
      expect(f.message.length).toBeGreaterThan(10);
    }
  });

  it.each(ALL_API_ERROR_CODES)('offers a clear "Try another repo" button for %s', async (code) => {
    renderError(code, API_ERROR_STATUS[code]);
    const alert = await screen.findByRole('alert');
    const another = within(alert).getByRole('link', { name: 'Try another repo' });
    expect(another).toHaveAttribute('href', '/');
    expect(another).toHaveClass('btn');
    expect(within(alert).queryByText('Check another repo')).toBeNull();
    // "Try again" only where trying again can help. Then it is the main action and "Try another
    // repo" is the quiet one beside it; otherwise "Try another repo" is the main action.
    const retry = within(alert).queryByRole('button', { name: 'Try again' });
    if (friendlyError(code, 'example-org/widget').retry) {
      expect(retry).toHaveClass('btn');
      expect(retry).not.toHaveClass('btn--quiet');
      expect(another).toHaveClass('btn--quiet');
    } else {
      expect(retry).toBeNull();
      expect(another).not.toHaveClass('btn--quiet');
    }
  });

  it('offers the example repos, and says that Provably reads public repos only', async () => {
    renderError('not_found_or_private', 404);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Or try one of these')).toBeInTheDocument();
    expect(EXAMPLE_REPOS.length).toBeGreaterThan(0);
    for (const repo of EXAMPLE_REPOS) {
      const chip = within(alert).getByRole('link', { name: repo });
      expect(chip).toHaveAttribute('href', `/${repo}`);
      expect(chip).toHaveClass('chip');
    }
    expect(alert).toHaveTextContent('Provably reads public repos only. It never asks you to log in.');
  });

  it('draws the branch line running out as decoration, and a sign that fits the error', async () => {
    const sign = () => document.querySelector('.state__sign')!;
    const first = renderError('github_rate_limited', 503, { retryAfterSeconds: 290 });
    const alert = await screen.findByRole('alert');
    const art = alert.querySelector('.state__art')!;
    expect(art).toHaveAttribute('aria-hidden', 'true');
    expect(art.querySelector('svg.rail-node--empty')).not.toBeNull();
    // Waiting fixes a rate limit: a clock, not a warning.
    expect(sign()).toHaveClass('state__sign--wait');
    expect(sign().querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    first.unmount();

    const second = renderError('rate_limited', 429);
    await screen.findByRole('alert');
    expect(sign()).toHaveClass('state__sign--wait');
    second.unmount();

    const third = renderError('not_found_or_private', 404);
    await screen.findByRole('alert');
    expect(sign()).toHaveClass('state__sign--info');
    third.unmount();

    renderError('internal_error', 500);
    await screen.findByRole('alert');
    expect(sign()).toHaveClass('state__sign--alert');
  });

  it('keeps the technical details away unless there are some', async () => {
    renderError('upstream_error', 502);
    const alert = await screen.findByRole('alert');
    expect(within(alert).queryByText('Technical details')).toBeNull();
    expect(alert.querySelector('details')).toBeNull();
  });

  it('marks the page as in error and no longer busy, with the back link still there', async () => {
    renderError('not_found_or_private', 404);
    await screen.findByRole('alert');
    expect(page()).toHaveAttribute('aria-busy', 'false');
    expect(page()).toHaveAttribute('data-state', 'error');
    expectBackLink();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('links to the repo on GitHub, except when the input itself is the problem', async () => {
    const first = renderError('not_found_or_private', 404);
    const github = within(await screen.findByRole('alert')).getByRole('link', { name: 'Open example-org/widget on GitHub' });
    expect(github).toHaveAttribute('href', 'https://github.com/example-org/widget');
    first.unmount();

    renderError('invalid_input', 400);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-code', 'invalid_input');
    expect(within(alert).queryByRole('link', { name: /on GitHub/ })).toBeNull();
    expect(within(alert).getByRole('link', { name: 'Try another repo' })).toBeInTheDocument();
  });

  it('says "not found or private", never just "not found"', async () => {
    renderError('not_found_or_private', 404);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Repo not found, or it is private');
    expect(alert).toHaveTextContent('only reports on public repos');
  });

  it('tells the visitor how long to wait when rate limited', async () => {
    renderError('github_rate_limited', 503, { retryAfterSeconds: 290 });
    expect(await screen.findByRole('alert')).toHaveTextContent('try again in about 5 minutes');
  });

  it('falls back on the Retry-After header', async () => {
    renderError('rate_limited', 429, {}, { 'Retry-After': '20' });
    expect(await screen.findByRole('alert')).toHaveTextContent('try again in about 20 seconds');
  });

  it.each<[string, number, ApiErrorCode | 'bad_response']>([
    ['unknown code with 404', 404, 'not_found_or_private'],
    ['unknown code with 504', 504, 'upstream_timeout'],
    ['unknown code with 500', 500, 'internal_error'],
    ['unknown code with 418', 418, 'bad_response'],
  ])('maps an %s', async (_label, status, expected) => {
    renderError('brand_new_code', status);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-code', expected);
  });

  it('handles a non-JSON error page', async () => {
    const fetchImpl = fetchReturning(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={() => sampleReport()} />);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-code', 'internal_error');
  });

  it('handles a 200 that is not a scan', async () => {
    const fetchImpl = fetchReturning(() => jsonResponse({ hello: 'world' }));
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={() => sampleReport()} />);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-code', 'bad_response');
  });

  it('handles a network failure and retries', async () => {
    let n = 0;
    const fetchImpl = fetchReturning(() => {
      n++;
      if (n === 1) throw new TypeError('Failed to fetch');
      return jsonResponse(sampleScan());
    });
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={() => sampleReport()} origin={ORIGIN} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not reach Provably');
    expect(page()).toHaveAttribute('data-state', 'error');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(page()).toHaveAttribute('data-state', 'loading');
    await reportReady();
    expect(fetchImpl.calls).toHaveLength(2);
    expect(page()).toHaveAttribute('data-state', 'ready');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('tablist', { name: 'Report sections' })).toBeInTheDocument();
  });

  it('handles analyze() throwing', async () => {
    const fetchImpl = fetchReturning(() => jsonResponse(sampleScan()));
    const analyze = () => {
      throw new Error('not implemented');
    };
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={analyze} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-code', 'analysis_failed');
    expect(alert).toHaveTextContent('Provably could not build the report');
    expect(alert).toHaveTextContent('not implemented');
    expect(within(alert).getByText('Technical details')).toBeInTheDocument();
    expect(within(alert).getByText('Technical details').closest('details')).toHaveTextContent('not implemented');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(alert).getByRole('link', { name: 'Try another repo' })).toHaveAttribute('href', '/');
  });

  it('uses window.fetch by default and survives it failing', async () => {
    render(<ReportPage repo={REPO} analyze={() => sampleReport()} />);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-code', 'network');
    expect(fetch).toHaveBeenCalledWith('/api/scan?repo=example-org%2Fwidget', expect.anything());
  });

  it('has no accessibility violations', async () => {
    const { container } = renderError('github_rate_limited', 503, { retryAfterSeconds: 290 });
    await screen.findByRole('alert');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
