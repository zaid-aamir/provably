import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { API_ERROR_STATUS, type ApiErrorCode, type Report, type ScanData } from '../../src/engine/types';
import { ReportPage } from '../../src/web/pages/report';
import { ALL_API_ERROR_CODES, friendlyError } from '../../src/web/report/errors';
import { badgeMarkdown } from '../../src/web/report/report-view';
import { FORBIDDEN_WORDING, fetchReturning, jsonResponse, sampleReport, sampleScan } from './helpers';

const REPO = { owner: 'example-org', name: 'widget' };
const ORIGIN = 'https://byline.example';

function renderReady(report: Report = sampleReport(), headers: Record<string, string> = {}) {
  const fetchImpl = fetchReturning(() => jsonResponse(sampleScan(), 200, headers));
  const analyze = vi.fn((_scan: ScanData) => report);
  const utils = render(<ReportPage repo={REPO} analyze={analyze} fetchImpl={fetchImpl} origin={ORIGIN} />);
  return { ...utils, fetchImpl, analyze };
}

async function ready() {
  return screen.findByRole('heading', { level: 2, name: 'Declared AI use' });
}

function renderError(code: string, status: number, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const fetchImpl = fetchReturning(() =>
    jsonResponse({ error: { code, message: 'server text', ...extra } }, status, headers),
  );
  const analyze = vi.fn((_scan: ScanData): Report => {
    throw new Error('should not run');
  });
  render(<ReportPage repo={REPO} analyze={analyze} fetchImpl={fetchImpl} origin={ORIGIN} />);
  return { fetchImpl, analyze };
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
});

describe('ReportPage: ready', () => {
  it('passes the fetched scan to analyze()', async () => {
    const { analyze } = renderReady();
    await ready();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0]?.[0].repo.nameWithOwner).toBe('example-org/widget');
  });

  it('shows both headlines with what they are a % of and the sample size', async () => {
    renderReady();
    await ready();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits).toHaveTextContent('At least 50% declared AI use');
    expect(commits).toHaveTextContent('3 of all 6 commits on main carry declared AI use.');
    expect(commits).toHaveTextContent('The repo has 6 commits in total; all of them were checked.');
    expect(commits).toHaveTextContent('Commit dates: 1 Oct 2026 to 30 Nov 2026.');
    expect(commits).toHaveTextContent('1 found only through SquashTrace');

    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs).toHaveTextContent('At least 66% declared AI use');
    expect(prs).toHaveTextContent('2 of all 3 merged pull requests into main (by creation date) carry declared AI use.');
    expect(prs).toHaveTextContent('Merge dates: 10 Nov 2026 to 30 Nov 2026.');
  });

  it('notes truncation and the total when only the latest items were checked', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, sampleSize: 500, total: 12345, truncated: true, declared: 4, percentFloor: 0 };
    report.headline.prs = { ...report.headline.prs, total: null, truncated: true };
    renderReady(report);
    await ready();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits).toHaveTextContent('Under 1% declared AI use');
    expect(commits).toHaveTextContent('4 of the latest 500 commits on main carry declared AI use.');
    expect(commits).toHaveTextContent('The repo has 12,345 commits in total. Only the latest 500 were checked');
    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs).toHaveTextContent('GitHub could not say how many merged pull requests the repo has in total.');
  });

  it('says "none found" for zero and "no data" for an empty sample, never "0%"', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, declared: 0, percentFloor: 0, byTier: { A: 0, B: 0 }, viaSquashTrace: 0 };
    report.headline.prs = {
      ...report.headline.prs,
      declared: 0,
      sampleSize: 0,
      total: 0,
      percentFloor: null,
      span: { oldest: null, newest: null },
      byTier: { A: 0, B: 0 },
      viaSquashTrace: 0,
    };
    renderReady(report);
    await ready();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits).toHaveTextContent('None declared AI use found');
    expect(commits).toHaveTextContent('No declared AI use was found in all 6 commits on main.');
    expect(commits).not.toHaveTextContent('0%');
    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs).toHaveTextContent('No data');
    expect(prs).toHaveTextContent('There were no merged pull requests to check.');
  });

  it('lists every evidence item with tier, tool, source, snippet, date and a GitHub link', async () => {
    const report = sampleReport();
    renderReady(report);
    await ready();
    const section = screen.getByRole('region', { name: /^Evidence/ });
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(report.evidence.length);
    for (const [i, item] of items.entries()) {
      const e = report.evidence[i]!;
      expect(item).toHaveAttribute('id', `ev-${e.id}`);
      expect(item).toHaveTextContent(`Tier ${e.tier}`);
      expect(item).toHaveTextContent(e.snippet);
      const link = within(item).getByRole('link', { name: /View on GitHub/ });
      expect(link).toHaveAttribute('href', e.url);
      expect(link.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    }
    const first = items[0]!;
    expect(first).toHaveTextContent('Claude · AI co-author line');
    expect(first).toHaveTextContent('Commit on the default branch');
    expect(first).toHaveTextContent('10 Nov 2026');
    expect(first).toHaveTextContent('Counted in both numbers');
    // Outside the sample: shown, but says it does not count.
    expect(items[5]!).toHaveTextContent('Not counted: outside the commits and pull requests checked');
    // Tier B tool label.
    expect(items[3]!).toHaveTextContent('Not named (declared by a person)');
  });

  it('labels and explains SquashTrace recoveries', async () => {
    renderReady();
    await ready();
    const item = document.getElementById('ev-p2-declaration')!;
    expect(within(item).getByText('SquashTrace')).toBeInTheDocument();
    expect(item).toHaveTextContent('Found only in pull request data');
    expect(document.getElementById('squashtrace-help')).toHaveTextContent('squash-merged');
    expect(document.getElementById('ev-c-a000003-co-author')).not.toHaveTextContent('Found only in pull request data');
  });

  it('shows repo config files as not counted, each with a link', async () => {
    renderReady();
    await ready();
    const files = screen.getByRole('region', { name: 'AI tool config files (shown, not counted)' });
    expect(files).toHaveTextContent('CLAUDE.md');
    expect(files).toHaveTextContent('.github/copilot-instructions.md');
    expect(files).toHaveTextContent('never change a number');
    const links = within(files).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const l of links) expect(l.getAttribute('href')).toMatch(/^https:\/\/github\.com\/example-org\/widget\/blob\//);
  });

  it('has a separate Patterns section with an accessible chart and tier C items', async () => {
    renderReady();
    await ready();
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    expect(patterns).toHaveTextContent('never change the numbers above');
    const chart = within(patterns).getByRole('img', { name: /Commits over time/ });
    expect(chart.tagName.toLowerCase()).toBe('svg');
    expect(chart.querySelectorAll('rect.chart-declared')).toHaveLength(3);
    // Text alternative: a data table.
    const table = within(patterns).getByRole('table', { name: 'Commits over time' });
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 6);
    expect(table).toHaveTextContent('Week of 9 Nov 2026');
    expect(patterns).toHaveTextContent('4 commits within 3 hours');
    expect(within(patterns).getByRole('link', { name: 'Compare view' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/github\.com\/example-org\/widget\/compare\//),
    );
    // Tier C lives here, not in the evidence list.
    const tierC = document.getElementById('ev-u-a000005-isaac');
    expect(tierC).not.toBeNull();
    expect(patterns).toContainElement(tierC);
    expect(tierC).toHaveTextContent('Not counted (cannot be verified)');
    const evidence = screen.getByRole('region', { name: /^Evidence/ });
    expect(evidence).not.toHaveTextContent('Isaac');
  });

  it('shades the part of the chart with no pull request data', async () => {
    const report = sampleReport();
    report.series.prCoverage = { kind: 'since', createdFrom: '2026-11-10T00:00:00Z' };
    renderReady(report);
    await ready();
    expect(document.querySelector('rect.chart-nodata')).not.toBeNull();
    expect(screen.getByText(/No pull request data for this period/)).toBeInTheDocument();
  });

  it('shows questions to ask with links to what prompted them', async () => {
    renderReady();
    await ready();
    const q = screen.getByRole('region', { name: 'Questions to ask' });
    expect(q).toHaveTextContent('not verdicts');
    expect(q).toHaveTextContent('Which parts did the tool help with');
    expect(within(q).getByRole('link', { name: 'Pull request #2: Fix pagination' })).toHaveAttribute('href', '#ev-p2-declaration');
    expect(within(q).getByRole('link', { name: '4 commits within 3 hours' })).toHaveAttribute('href', '#pat-pat-burst-1');
  });

  it("always shows the \"What this can't detect\" note, even without engine notes", async () => {
    const report = sampleReport();
    report.notes = [];
    renderReady(report);
    await ready();
    const note = screen.getByRole('complementary', { name: "What this can't detect" });
    expect(note).toHaveTextContent('AI use that nobody declared');
  });

  it('shows scan warnings, the rename and the cache status', async () => {
    const report = sampleReport();
    report.source.limits.warnings = ['pr_commits_partial', 'some_future_code'];
    renderReady(report, { 'X-Byline-Cache': 'hit' });
    await ready();
    const scan = screen.getByRole('region', { name: 'About this scan' });
    expect(scan).toHaveTextContent('SquashTrace may have missed');
    expect(scan).toHaveTextContent('some_future_code');
    expect(scan).toHaveTextContent('a saved copy');
    expect(screen.getByText(/You asked for/)).toHaveTextContent('Example-Org/widget-old');
  });

  it('offers a share link and badge markdown', async () => {
    renderReady();
    await ready();
    expect(screen.getByLabelText('Link to this report')).toHaveValue('https://byline.example/example-org/widget');
    const badge = screen.getByLabelText('README badge (Markdown)');
    expect(badge).toHaveValue(
      '[![Byline report](https://img.shields.io/endpoint?url=https%3A%2F%2Fbyline.example%2Fbadge%2Fexample-org%2Fwidget)](https://byline.example/example-org/widget)',
    );
    expect(badgeMarkdown(REPO, ORIGIN)).toContain('https://img.shields.io/endpoint?url=');
  });

  it('copies the share link', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderReady();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to this report' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://byline.example/example-org/widget'));
    expect(await screen.findByText('Copied.')).toBeInTheDocument();
  });

  it('shows a "show all" button for long evidence lists', async () => {
    const report = sampleReport();
    const base = report.evidence[0]!;
    report.evidence = Array.from({ length: 60 }, (_, i) => ({ ...base, id: `e${i}` }));
    renderReady(report);
    await ready();
    const section = screen.getByRole('region', { name: /^Evidence/ });
    expect(within(section).getAllByRole('listitem')).toHaveLength(50);
    fireEvent.click(within(section).getByRole('button', { name: 'Show all 60 items' }));
    expect(within(section).getAllByRole('listitem')).toHaveLength(60);
  });

  it('never renders a non-GitHub link from report data', async () => {
    const report = sampleReport();
    report.evidence[0] = { ...report.evidence[0]!, url: 'javascript:alert(1)' as never };
    renderReady(report);
    await ready();
    const item = document.getElementById('ev-c-a000003-co-author')!;
    expect(within(item).queryByRole('link')).toBeNull();
    expect(item).toHaveTextContent('no valid GitHub link');
  });

  it('has no accessibility violations', async () => {
    const { container } = renderReady();
    await ready();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('never uses forbidden wording', async () => {
    renderReady();
    await ready();
    expect(document.body.textContent).not.toMatch(FORBIDDEN_WORDING);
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
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await ready();
    expect(fetchImpl.calls).toHaveLength(2);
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
  });

  it('uses window.fetch by default and survives it failing', async () => {
    render(<ReportPage repo={REPO} analyze={() => sampleReport()} />);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-code', 'network');
    expect(fetch).toHaveBeenCalledWith('/api/scan?repo=example-org%2Fwidget', expect.anything());
  });
});
