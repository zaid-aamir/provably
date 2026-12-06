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

function expectBackLink() {
  const back = screen.getByRole('link', { name: 'New search' });
  expect(back).toHaveAttribute('href', '/');
  expect(back).toHaveClass('back-link');
  // It comes before the page heading.
  expect(back.compareDocumentPosition(screen.getByRole('heading', { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('ReportPage: loading', () => {
  it('shows a loading state while the scan runs, with the repo name as heading', () => {
    const fetchImpl = fetchReturning(() => new Promise<Response>(() => {}));
    render(<ReportPage repo={REPO} fetchImpl={fetchImpl} analyze={() => sampleReport()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Reading example-org/widget from GitHub');
    expect(screen.getByText(/10 to 30 seconds/)).toBeInTheDocument();
    expect(fetchImpl.calls).toEqual(['/api/scan?repo=example-org%2Fwidget']);
  });

  it('marks the page as busy and loading, with a way back to the search', () => {
    render(<ReportPage repo={REPO} fetchImpl={fetchReturning(() => new Promise<Response>(() => {}))} />);
    expect(page()).toHaveAttribute('aria-busy', 'true');
    expect(page()).toHaveAttribute('data-state', 'loading');
    expectBackLink();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says how long it has been after a few seconds', async () => {
    vi.useFakeTimers();
    try {
      render(<ReportPage repo={REPO} fetchImpl={fetchReturning(() => new Promise<Response>(() => {}))} />);
      expect(screen.queryByText(/seconds so far/)).toBeNull();
      await act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.queryByText(/seconds so far/)).toBeNull();
      await act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByText('4 seconds so far.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ReportPage repo={REPO} fetchImpl={fetchReturning(() => new Promise<Response>(() => {}))} />);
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
    expect(document.querySelector('.loading')).toBeNull();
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
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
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
    expect(another).toHaveClass('button', 'secondary');
    expect(within(alert).queryByText('Check another repo')).toBeNull();
    // "Try again" only where trying again can help.
    const retry = within(alert).queryByRole('button', { name: 'Try again' });
    if (friendlyError(code, 'example-org/widget').retry) expect(retry).not.toBeNull();
    else expect(retry).toBeNull();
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
    expect(alert).toHaveTextContent('Could not reach Byline');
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
    expect(alert).toHaveTextContent('Byline could not build the report');
    expect(alert).toHaveTextContent('not implemented');
    expect(within(alert).getByText('Technical details')).toBeInTheDocument();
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
