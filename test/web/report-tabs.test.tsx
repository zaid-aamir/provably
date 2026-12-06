/**
 * The finished report, part 2: the tabs (Evidence | Patterns | Questions to ask | About this
 * scan), what the three tabs that start hidden show, deep links (#patterns, #ev-...) and
 * "reveal" (a link to an item opens the item's tab and goes to it).
 * The Tabs component by itself is covered in tabs.test.tsx.
 */
import { fireEvent, render, screen, within } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CacheStatus, Report } from '../../src/engine/types';
import { App } from '../../src/web/app';
import { ReportView } from '../../src/web/report/report-view';
import { REPORT_TABS, tabForElementId, type ReportTabId } from '../../src/web/report/reveal';
import { ORIGIN, REPO, jsonResponse, openTab, renderReady, reportPanel, reportReady, sampleReport, sampleScan } from './helpers';

const tabButton = (id: ReportTabId) => document.getElementById(`report-tab-${id}`)!;

/** Exactly this tab is selected and exactly its panel is shown. */
function expectOpen(id: ReportTabId) {
  for (const t of REPORT_TABS) {
    expect(tabButton(t)).toHaveAttribute('aria-selected', t === id ? 'true' : 'false');
    expect(tabButton(t)).toHaveAttribute('tabindex', t === id ? '0' : '-1');
    if (t === id) expect(reportPanel(t)).toBeVisible();
    else expect(reportPanel(t)).not.toBeVisible();
  }
}

/** Change the address hash the way the browser does (typing it, back/forward). */
function goToHash(hash: string) {
  history.replaceState(null, '', hash);
  fireEvent(window, new HashChangeEvent('hashchange'));
}

/** jsdom has no scrollIntoView: add one to see what the page scrolls to. */
function stubScrollIntoView() {
  const scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
  return scrollIntoView;
}

/**
 * Safari and Firefox throw when a page changes the address too often (an arrow key held down on
 * the tabs gets there): make every history.replaceState call fail like that.
 */
function refuseAddressChanges() {
  return vi.spyOn(history, 'replaceState').mockImplementation(() => {
    throw new DOMException('Attempt to use history.replaceState() more than 100 times per 30 seconds', 'SecurityError');
  });
}

/** A report with 60 evidence items (e0 ... e59) and questions based on some of them. */
function longReport(basisIds: string[]): Report {
  const report = sampleReport();
  const base = report.evidence[0]!;
  report.evidence = Array.from({ length: 60 }, (_, i) => ({ ...base, id: `e${i}`, subject: { ...base.subject, title: `Change ${i}` } }) as typeof base);
  report.questions = basisIds.map((id) => ({ id: `q-${id}`, text: `About ${id}?`, basis: { patternIds: [], evidenceIds: [id] } }));
  return report;
}

const evidenceItems = () => within(screen.getByRole('region', { name: /^Evidence/ })).getAllByRole('listitem');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('ReportPage: tabs', () => {
  it('has four tabs in a named tab list, with Evidence open first', async () => {
    renderReady();
    await reportReady();
    const list = screen.getByRole('tablist', { name: 'Report sections' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((t) => t.id)).toEqual(['report-tab-evidence', 'report-tab-patterns', 'report-tab-questions', 'report-tab-about-scan']);
    expect(tabs.map((t) => t.querySelector('.tab-label')?.textContent)).toEqual([
      'Evidence',
      'Patterns',
      'Questions to ask',
      'About this scan',
    ]);
    expect(REPORT_TABS).toEqual(['evidence', 'patterns', 'questions', 'about-scan']);
    expectOpen('evidence');
  });

  it('shows how many evidence items there are on the Evidence tab only', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    expect(report.evidence).toHaveLength(6);
    expect(tabButton('evidence').querySelector('.tab-count')).toHaveTextContent('6 items');
    expect(screen.getByRole('tab', { name: /^Evidence 6 ?items$/ })).toBe(tabButton('evidence'));
    for (const id of ['patterns', 'questions', 'about-scan'] as const) {
      expect(tabButton(id).querySelector('.tab-count')).toBeNull();
    }
    expect(screen.getByRole('tab', { name: 'Patterns' })).toBe(tabButton('patterns'));
    expect(screen.getByRole('tab', { name: 'Questions to ask' })).toBe(tabButton('questions'));
    expect(screen.getByRole('tab', { name: 'About this scan' })).toBe(tabButton('about-scan'));
  });

  it('wires every tab to its panel and keeps all four panels mounted', async () => {
    renderReady();
    await reportReady();
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(4);
    for (const id of REPORT_TABS) {
      expect(tabButton(id)).toHaveAttribute('aria-controls', `report-panel-${id}`);
      expect(reportPanel(id)).toHaveAttribute('role', 'tabpanel');
      expect(reportPanel(id)).toHaveAttribute('aria-labelledby', `report-tab-${id}`);
      expect(reportPanel(id)).toHaveAttribute('tabindex', '0');
    }
    // Hidden panels are still in the page: their headings and item ids exist.
    expect(reportPanel('patterns')).toHaveAttribute('hidden');
    expect(reportPanel('patterns')).toContainElement(document.getElementById('pat-pat-burst-1'));
    expect(reportPanel('patterns')).toContainElement(document.getElementById('patterns-title'));
    expect(reportPanel('questions')).toContainElement(document.getElementById('questions-title'));
    expect(reportPanel('about-scan')).toContainElement(document.getElementById('scan-title'));
    expect(reportPanel('about-scan')).toContainElement(document.getElementById('tools-title'));
    // Role queries do not see inside a hidden panel.
    expect(screen.queryByRole('region', { name: 'Patterns (not counted)' })).toBeNull();
  });

  it('opens a tab on click and hides the others', async () => {
    renderReady();
    await reportReady();
    openTab('Patterns');
    expectOpen('patterns');
    expect(screen.getByRole('tabpanel', { name: 'Patterns' })).toBe(reportPanel('patterns'));
    expect(screen.getByRole('region', { name: 'Patterns (not counted)' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Evidence/ })).toBeNull();

    openTab('Questions to ask');
    expectOpen('questions');
    openTab('About this scan');
    expectOpen('about-scan');
    openTab(/^Evidence/);
    expectOpen('evidence');
  });

  it('moves between tabs with the arrow keys, Home and End, and focus follows', async () => {
    renderReady();
    await reportReady();
    tabButton('evidence').focus();

    fireEvent.keyDown(tabButton('evidence'), { key: 'ArrowRight' });
    expectOpen('patterns');
    expect(tabButton('patterns')).toHaveFocus();

    fireEvent.keyDown(tabButton('patterns'), { key: 'End' });
    expectOpen('about-scan');
    expect(tabButton('about-scan')).toHaveFocus();

    fireEvent.keyDown(tabButton('about-scan'), { key: 'ArrowRight' });
    expectOpen('evidence');
    expect(tabButton('evidence')).toHaveFocus();

    fireEvent.keyDown(tabButton('evidence'), { key: 'ArrowLeft' });
    expectOpen('about-scan');
    expect(tabButton('about-scan')).toHaveFocus();

    fireEvent.keyDown(tabButton('about-scan'), { key: 'ArrowLeft' });
    expectOpen('questions');

    fireEvent.keyDown(tabButton('questions'), { key: 'Home' });
    expectOpen('evidence');
    expect(tabButton('evidence')).toHaveFocus();
  });

  it('remembers the picked tab in the address without adding a history entry', async () => {
    renderReady();
    await reportReady();
    const push = vi.spyOn(history, 'pushState');
    const entries = history.length;
    const path = location.pathname;

    openTab('Patterns');
    expect(location.hash).toBe('#patterns');
    openTab('About this scan');
    expect(location.hash).toBe('#about-scan');
    fireEvent.keyDown(tabButton('about-scan'), { key: 'ArrowLeft' });
    expect(location.hash).toBe('#questions');
    openTab(/^Evidence/);
    expect(location.hash).toBe('#evidence');

    expect(location.pathname).toBe(path);
    expect(history.length).toBe(entries);
    expect(push).not.toHaveBeenCalled();
  });

  it('still opens tabs, with focus following, when the browser refuses to change the address', async () => {
    renderReady();
    await reportReady();
    const refused = refuseAddressChanges();
    try {
      tabButton('evidence').focus();
      fireEvent.keyDown(tabButton('evidence'), { key: 'ArrowRight' });
      expectOpen('patterns');
      expect(tabButton('patterns')).toHaveFocus();
      fireEvent.keyDown(tabButton('patterns'), { key: 'End' });
      expectOpen('about-scan');
      expect(tabButton('about-scan')).toHaveFocus();
      openTab('Questions to ask');
      expectOpen('questions');
      expect(refused).toHaveBeenCalledTimes(3);
      expect(location.hash).toBe('');
    } finally {
      refused.mockRestore();
    }
  });

  it('has no accessibility violations with each tab open', async () => {
    const { container } = renderReady();
    await reportReady();
    for (const id of REPORT_TABS) {
      fireEvent.click(tabButton(id));
      expectOpen(id);
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations.map((v) => `${id}: ${v.id}: ${v.help}`)).toEqual([]);
    }
  });
});

describe('ReportPage: patterns tab', () => {
  it('has a separate Patterns section with an accessible chart and tier C items', async () => {
    renderReady();
    await reportReady();
    openTab('Patterns');
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    expect(reportPanel('patterns')).toContainElement(patterns);
    expect(patterns).toHaveTextContent('not proof');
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
    expect(tierC).toHaveAttribute('tabindex', '-1');
    expect(reportPanel('evidence')).not.toHaveTextContent('Isaac');
    expect(reportPanel('evidence')).not.toContainElement(tierC);
  });

  it('lists every observation with its id, so links can go to it', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    for (const p of report.patterns) {
      const item = document.getElementById(`pat-${p.id}`)!;
      expect(patterns).toContainElement(item);
      expect(item).toHaveAttribute('tabindex', '-1');
      expect(within(item).getByRole('heading', { level: 4, name: p.title })).toBeInTheDocument();
      expect(within(item).getAllByRole('link').length).toBeGreaterThan(0);
    }
  });

  it('says so when there are no patterns and no unverified agents', async () => {
    const report = sampleReport();
    report.patterns = [];
    report.unverified = [];
    report.questions = [];
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    expect(patterns).toHaveTextContent('No notable patterns.');
    expect(patterns).toHaveTextContent('None seen.');
  });

  it('shades the part of the chart with no pull request data', async () => {
    const report = sampleReport();
    report.series.prCoverage = { kind: 'since', createdFrom: '2026-11-10T00:00:00Z' };
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    expect(reportPanel('patterns').querySelector('rect.chart-nodata')).not.toBeNull();
    expect(screen.getByText(/No pull request data for this period/)).toBeVisible();
  });
});

describe('ReportPage: questions tab', () => {
  it('shows questions to ask with links to what prompted them', async () => {
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    const q = screen.getByRole('region', { name: 'Questions to ask' });
    expect(reportPanel('questions')).toContainElement(q);
    expect(q).toHaveTextContent('not verdicts');
    expect(q).toHaveTextContent('Which parts did the tool help with');
    expect(within(q).getByRole('link', { name: 'Pull request #2: Fix pagination' })).toHaveAttribute('href', '#ev-p2-declaration');
    expect(within(q).getByRole('link', { name: '4 commits within 3 hours' })).toHaveAttribute('href', '#pat-pat-burst-1');
  });

  it('offers a general question when there are none for this repo', async () => {
    const report = sampleReport();
    report.questions = [];
    renderReady(report);
    await reportReady();
    openTab('Questions to ask');
    const q = screen.getByRole('region', { name: 'Questions to ask' });
    expect(q).toHaveTextContent('No specific questions for this repo.');
    expect(q).toHaveTextContent('How did you build this, and which tools helped?');
  });
});

describe('ReportPage: about this scan tab', () => {
  it('shows scan warnings, the rename and the cache status', async () => {
    const report = sampleReport();
    report.source.limits.warnings = ['pr_commits_partial', 'some_future_code'];
    renderReady(report, { 'X-Byline-Cache': 'hit' });
    await reportReady();
    // The rename note is part of the header, above the tabs.
    const rename = screen.getByText(/You asked for/);
    expect(rename).toHaveTextContent('Example-Org/widget-old');
    expect(rename.closest('[role="tabpanel"]')).toBeNull();

    openTab('About this scan');
    const scan = screen.getByRole('region', { name: 'About this scan' });
    expect(reportPanel('about-scan')).toContainElement(scan);
    expect(scan).toHaveTextContent('SquashTrace may have missed');
    expect(scan).toHaveTextContent('some_future_code');
    expect(scan).toHaveTextContent('a saved copy');
    expect(rename).toBeVisible();
  });

  it('says when the data was fetched, the commit checked, the limits and the engine notes', async () => {
    renderReady();
    await reportReady();
    openTab('About this scan');
    const scan = screen.getByRole('region', { name: 'About this scan' });
    expect(scan).toHaveTextContent('Data fetched from GitHub on 1 Dec 2026');
    expect(scan).not.toHaveTextContent('a saved copy');
    expect(within(scan).getByRole('link', { name: 'a000000' })).toHaveAttribute(
      'href',
      'https://github.com/example-org/widget/commit/a000000000000000000000000000000000000006',
    );
    expect(scan).toHaveTextContent('Limits: up to 500 latest commits and 200 latest merged pull requests are checked.');
    expect(scan).toHaveTextContent('Based on the latest 6 commits and 3 merged pull requests.');
    expect(within(scan).getByRole('link', { name: 'Source' })).toHaveAttribute('href', 'https://github.com/example-org/widget/commits/main');
    expect(scan).toHaveTextContent('This repo was renamed or moved');
    // The "can't detect" note is not repeated here: it has its own place above the tabs.
    expect(scan).not.toHaveTextContent('Undeclared AI use leaves no trace');
  });

  it('says when a large repo is scanned fresh each time, and when limits were hit', async () => {
    const report = sampleReport();
    report.source.limits.hit = { ...report.source.limits.hit, commitsPerPr: [7, 9], budget: true };
    renderReady(report, { 'X-Byline-Cache': 'bypass' });
    await reportReady();
    openTab('About this scan');
    const scan = screen.getByRole('region', { name: 'About this scan' });
    expect(scan).toHaveTextContent('this large repo is scanned fresh each time');
    expect(scan).toHaveTextContent('2 pull requests had more than 50 commits; only the first 50 of each were checked.');
    expect(scan).toHaveTextContent('The scan reached its limit of GitHub requests');
  });

  it('holds the By tool table', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    openTab('About this scan');
    const tools = screen.getByRole('region', { name: 'By tool' });
    expect(reportPanel('about-scan')).toContainElement(tools);
    // After the scan notes.
    const scan = screen.getByRole('region', { name: 'About this scan' });
    expect(scan.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tools).toHaveTextContent('these rows can overlap');
    const table = within(tools).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Tool',
      'Tier',
      'Commits',
      'Merged pull requests',
      'Config files',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(report.tools.length);
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual(
      report.tools.map((t) => [t.tier, String(t.commits), String(t.prs), String(t.files)]),
    );
    expect(within(table).getAllByRole('rowheader').map((h) => h.textContent)).toEqual([
      'Claude',
      'Devin',
      'Cursor',
      'Not named (declared by a person)',
      'Copilot',
    ]);
  });

  it('leaves the By tool table out when no tool was found', async () => {
    const report = sampleReport();
    report.tools = [];
    renderReady(report);
    await reportReady();
    openTab('About this scan');
    expect(screen.queryByRole('region', { name: 'By tool' })).toBeNull();
    expect(document.getElementById('tools-title')).toBeNull();
  });
});

describe('ReportPage: deep links', () => {
  it.each<[string, ReportTabId]>([
    ['#evidence', 'evidence'],
    ['#patterns', 'patterns'],
    ['#questions', 'questions'],
    ['#about-scan', 'about-scan'],
  ])('opens the tab named by %s when the page loads', async (hash, id) => {
    const scrollIntoView = stubScrollIntoView();
    history.replaceState(null, '', `/example-org/widget${hash}`);
    renderReady();
    await reportReady();
    expectOpen(id);
    // A tab link does not move the page or the focus.
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.querySelector('.is-revealed')).toBeNull();
    expect(location.hash).toBe(hash);
  });

  it.each<[string, ReportTabId]>([
    ['#ev-p2-c-b000001-author', 'evidence'],
    ['#ev-f-copilot-instructions', 'evidence'],
    ['#squashtrace-help', 'evidence'],
    ['#ev-u-a000005-isaac', 'patterns'],
    ['#pat-pat-branches', 'patterns'],
  ])('goes to the item named by %s when the page loads', async (hash, id) => {
    const scrollIntoView = stubScrollIntoView();
    history.replaceState(null, '', `/example-org/widget${hash}`);
    renderReady();
    await reportReady();
    expectOpen(id);
    const item = document.getElementById(hash.slice(1))!;
    expect(reportPanel(id)).toContainElement(item);
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(scrollIntoView.mock.instances).toEqual([item]);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  });

  it('expands "Show all" when the page loads with a link to a later evidence item', async () => {
    history.replaceState(null, '', '/example-org/widget#ev-e40');
    renderReady(longReport([]));
    await reportReady();
    expectOpen('evidence');
    expect(evidenceItems()).toHaveLength(60);
    const item = document.getElementById('ev-e40')!;
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
  });

  it.each(['', '#', '#main', '#nonsense', '#ev-not-in-this-report', '#%E0%A4%A'])(
    'opens Evidence and reveals nothing for the address hash "%s"',
    async (hash) => {
      const scrollIntoView = stubScrollIntoView();
      history.replaceState(null, '', `/example-org/widget${hash}`);
      renderReady();
      await reportReady();
      expectOpen('evidence');
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(document.querySelector('.is-revealed')).toBeNull();
    },
  );

  it('follows the address hash when it changes', async () => {
    renderReady();
    await reportReady();
    expectOpen('evidence');

    goToHash('#about-scan');
    expectOpen('about-scan');

    goToHash('#ev-mc-old-session');
    expectOpen('evidence');
    expect(document.getElementById('ev-mc-old-session')).toHaveClass('is-revealed');
    expect(document.getElementById('ev-mc-old-session')).toHaveFocus();

    goToHash('#pat-pat-burst-1');
    expectOpen('patterns');
    expect(document.getElementById('pat-pat-burst-1')).toHaveClass('is-revealed');
    expect(document.getElementById('ev-mc-old-session')).not.toHaveClass('is-revealed');

    // Hashes that are not about the report (the "Skip to content" link) change nothing.
    goToHash('#main');
    expectOpen('patterns');
    goToHash('#questions');
    expectOpen('questions');
  });

  it('stops following the address once the report is gone', async () => {
    const { unmount } = renderReady();
    await reportReady();
    const remove = vi.spyOn(window, 'removeEventListener');
    unmount();
    expect(remove).toHaveBeenCalledWith('hashchange', expect.any(Function));
    expect(() => goToHash('#patterns')).not.toThrow();
  });
});

describe('tabForElementId', () => {
  const report = sampleReport();

  it('finds counted evidence and config files in the Evidence tab', () => {
    for (const e of [...report.evidence, ...report.repoEvidence]) expect(tabForElementId(`ev-${e.id}`, report)).toBe('evidence');
  });

  it('finds unverified (tier C) items and patterns in the Patterns tab', () => {
    for (const e of report.unverified) expect(tabForElementId(`ev-${e.id}`, report)).toBe('patterns');
    for (const p of report.patterns) expect(tabForElementId(`pat-${p.id}`, report)).toBe('patterns');
  });

  it('answers null for anything else', () => {
    for (const id of ['', 'ev-', 'ev-nope', 'evidence', 'patterns', 'main', 'squashtrace-help', 'p2-declaration', 'EV-p2-declaration']) {
      expect(tabForElementId(id, report)).toBeNull();
    }
  });
});

describe('ReportPage: links to items in other tabs', () => {
  it('opens the Evidence tab from a "Based on" link, goes to the item and highlights it for a moment', async () => {
    const scrollIntoView = stubScrollIntoView();
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    scrollIntoView.mockClear();
    vi.useFakeTimers();

    const link = within(screen.getByRole('region', { name: 'Questions to ask' })).getByRole('link', {
      name: 'Pull request #2: Fix pagination',
    });
    // The click is handled here (default prevented): the browser cannot scroll to a hidden item.
    expect(fireEvent.click(link)).toBe(false);

    expectOpen('evidence');
    const item = document.getElementById('ev-p2-declaration')!;
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(location.hash).toBe('#ev-p2-declaration');
    // First the tab comes into view in the tab list, then the page goes to the item.
    expect(scrollIntoView.mock.instances).toEqual([tabButton('evidence'), item]);
    expect(scrollIntoView.mock.calls).toEqual([[{ block: 'nearest', inline: 'nearest' }], [{ block: 'center' }]]);

    vi.advanceTimersByTime(1500);
    expect(item).toHaveClass('is-revealed');
    vi.advanceTimersByTime(1000);
    expect(item).not.toHaveClass('is-revealed');
    expect(item).toHaveClass('evidence');
  });

  it('opens the Patterns tab from a link to a pattern', async () => {
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }));
    expectOpen('patterns');
    const item = document.getElementById('pat-pat-burst-1')!;
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(location.hash).toBe('#pat-pat-burst-1');
  });

  it('expands "Show all" when the link points past the first 8 evidence items', async () => {
    renderReady(longReport(['e40', 'e2']));
    await reportReady();
    expect(evidenceItems()).toHaveLength(8);
    expect(document.getElementById('ev-e40')).toBeNull();

    openTab('Questions to ask');
    fireEvent.click(screen.getByRole('link', { name: /Change 40$/ }));
    expectOpen('evidence');
    expect(evidenceItems()).toHaveLength(60);
    const item = document.getElementById('ev-e40')!;
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();

    // Going to an early item afterwards moves the highlight and keeps the list open.
    openTab('Questions to ask');
    fireEvent.click(screen.getByRole('link', { name: /Change 2$/ }));
    expectOpen('evidence');
    expect(evidenceItems()).toHaveLength(60);
    expect(document.getElementById('ev-e2')).toHaveClass('is-revealed');
    expect(item).not.toHaveClass('is-revealed');
  });

  it('does not expand "Show all" for a link to one of the first 8 items', async () => {
    renderReady(longReport(['e7']));
    await reportReady();
    openTab('Questions to ask');
    fireEvent.click(screen.getByRole('link', { name: /Change 7$/ }));
    expectOpen('evidence');
    expect(evidenceItems()).toHaveLength(8);
    expect(document.getElementById('ev-e7')).toHaveClass('is-revealed');
    expect(screen.getByRole('button', { name: 'Show all 60 items' })).toBeInTheDocument();
  });

  it('goes to tier C items in the Patterns tab and config files in the Evidence tab', async () => {
    const report = sampleReport();
    report.questions = [
      { id: 'q-c', text: 'About the agent?', basis: { patternIds: [], evidenceIds: ['u-a000005-isaac'] } },
      { id: 'q-f', text: 'About the config file?', basis: { patternIds: [], evidenceIds: ['f-claude-md'] } },
    ];
    renderReady(report);
    await reportReady();
    openTab('Questions to ask');
    const q = screen.getByRole('region', { name: 'Questions to ask' });
    const [toAgent, toFile] = within(q).getAllByRole('link');
    expect(toAgent).toHaveAttribute('href', '#ev-u-a000005-isaac');
    expect(toFile).toHaveAttribute('href', '#ev-f-claude-md');

    fireEvent.click(toAgent!);
    expectOpen('patterns');
    expect(document.getElementById('ev-u-a000005-isaac')).toHaveClass('is-revealed');

    openTab('Questions to ask');
    fireEvent.click(toFile!);
    expectOpen('evidence');
    expect(document.getElementById('ev-f-claude-md')).toHaveClass('is-revealed');
    expect(document.getElementById('ev-f-claude-md')).toHaveFocus();
    expect(document.getElementById('ev-u-a000005-isaac')).not.toHaveClass('is-revealed');
  });

  it('opens the Evidence tab from the SquashTrace link in the summary', async () => {
    renderReady();
    await reportReady();
    openTab('Patterns');
    const link = within(screen.getByRole('region', { name: 'Of commits' })).getByRole('link', { name: 'SquashTrace' });
    expect(link).toHaveAttribute('href', '#squashtrace-help');
    expect(fireEvent.click(link)).toBe(false);
    expectOpen('evidence');
    const help = document.getElementById('squashtrace-help')!;
    expect(help).toHaveClass('is-revealed');
    expect(help).toHaveFocus();
    expect(location.hash).toBe('#squashtrace-help');
  });

  it('goes to the same item again when its link is used a second time', async () => {
    const scrollIntoView = stubScrollIntoView();
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }));
    const item = document.getElementById('pat-pat-burst-1')!;
    expect(item).toHaveClass('is-revealed');
    vi.advanceTimersByTime(2500);
    expect(item).not.toHaveClass('is-revealed');

    // The visitor reads on, comes back to the question and uses its link again.
    openTab('Questions to ask');
    expect(item).not.toBeVisible();
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }));
    expectOpen('patterns');
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(scrollIntoView.mock.instances).toEqual([tabButton('patterns'), item]);
    vi.advanceTimersByTime(2500);
    expect(item).not.toHaveClass('is-revealed');
  });

  it('still goes to the item when the browser refuses to change the address', async () => {
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    const refused = refuseAddressChanges();
    try {
      // Still handled here (default prevented), so the browser does not try to jump to a hidden item.
      expect(fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }))).toBe(false);
      expectOpen('patterns');
      const item = document.getElementById('pat-pat-burst-1')!;
      expect(item).toHaveClass('is-revealed');
      expect(item).toHaveFocus();
      expect(refused).toHaveBeenCalledTimes(1);
    } finally {
      refused.mockRestore();
    }
  });

  it('leaves Ctrl/Cmd/Shift-clicks to the browser (open in a new tab or window)', async () => {
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    const link = screen.getByRole('link', { name: '4 commits within 3 hours' });
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
      // Stop jsdom from following the link itself, after the page's own handler has run.
      window.addEventListener('click', (e) => e.preventDefault(), { once: true });
      const prevented = vi.spyOn(event, 'preventDefault');
      fireEvent(link, event);
      expect(prevented).toHaveBeenCalledTimes(1);
      expectOpen('questions');
      expect(document.querySelector('.is-revealed')).toBeNull();
    }
  });

  it('clears the highlight timer when the report goes away', async () => {
    const { unmount } = renderReady();
    await reportReady();
    openTab('Questions to ask');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }));
    const item = document.getElementById('pat-pat-burst-1')!;
    expect(item).toHaveClass('is-revealed');

    unmount();
    expect(item).not.toHaveClass('is-revealed');
    // If the timer were still running, it would take this class off again.
    item.classList.add('is-revealed');
    vi.advanceTimersByTime(10_000);
    expect(item).toHaveClass('is-revealed');
  });
});

describe('ReportView: rendering again', () => {
  const view = (report: Report, cache: CacheStatus | null) => <ReportView report={report} requested={REPO} cache={cache} origin={ORIGIN} />;

  it('keeps the open tab, and does not go to the last item again, when the report renders again', () => {
    const scrollIntoView = stubScrollIntoView();
    const report = sampleReport();
    const { rerender } = render(view(report, null));
    expectOpen('evidence');
    openTab('Questions to ask');
    fireEvent.click(screen.getByRole('link', { name: '4 commits within 3 hours' }));
    expectOpen('patterns');
    const item = document.getElementById('pat-pat-burst-1')!;
    expect(item).toHaveFocus();
    // The visitor moves on from the item.
    tabButton('patterns').focus();
    scrollIntoView.mockClear();

    // Another prop changes.
    rerender(view(report, 'hit'));
    expectOpen('patterns');
    // The report is worked out again: an equal report, but a new object.
    rerender(view(sampleReport(), 'hit'));
    expectOpen('patterns');
    expect(document.getElementById('pat-pat-burst-1')).toBe(item);
    expect(tabButton('patterns')).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();

    // The address is read when the report first appears and when it changes, not on every render.
    history.replaceState(null, '', '#about-scan');
    rerender(view(report, 'miss'));
    expectOpen('patterns');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('keeps a long evidence list open when the report renders again', () => {
    const report = longReport(['e40']);
    const { rerender } = render(view(report, null));
    expect(evidenceItems()).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 60 items' }));
    expect(evidenceItems()).toHaveLength(60);
    rerender(view(report, 'hit'));
    expectOpen('evidence');
    expect(evidenceItems()).toHaveLength(60);
  });

  it('still follows the address after the report has rendered again', () => {
    const report = sampleReport();
    const { rerender } = render(view(report, null));
    rerender(view(sampleReport(), null));
    goToHash('#questions');
    expectOpen('questions');
    goToHash('#ev-u-a000005-isaac');
    expectOpen('patterns');
    expect(document.getElementById('ev-u-a000005-isaac')).toHaveClass('is-revealed');
  });
});

describe('ReportPage inside the app', () => {
  /** The whole app on a report address: the router, the real analyze() and a scan from the fixtures. */
  async function renderApp(hash = '') {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(sampleScan())),
    );
    history.replaceState(null, '', `/example-org/widget${hash}`);
    const utils = render(<App />);
    await reportReady();
    return utils;
  }

  it('stays on the report when a tab is picked: only the hash changes', async () => {
    await renderApp();
    const scrollTo = vi.spyOn(window, 'scrollTo');
    const entries = history.length;
    openTab('Patterns');
    expectOpen('patterns');
    expect(location.pathname).toBe('/example-org/widget');
    expect(location.hash).toBe('#patterns');
    expect(history.length).toBe(entries);
    // The router did not treat it as going to another page.
    expect(scrollTo).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
  });

  it('stays on the report when a link to an item is used', async () => {
    await renderApp();
    const scrollTo = vi.spyOn(window, 'scrollTo');
    openTab('Questions to ask');
    const links = within(reportPanel('questions')).getAllByRole('link');
    const toEvidence = links.find((l) => l.getAttribute('href')?.startsWith('#ev-'));
    const toPattern = links.find((l) => l.getAttribute('href')?.startsWith('#pat-'));
    expect(toEvidence).toBeDefined();
    expect(toPattern).toBeDefined();

    fireEvent.click(toPattern!);
    expectOpen('patterns');
    expect(location.pathname).toBe('/example-org/widget');
    expect(location.hash).toBe(toPattern!.getAttribute('href'));
    expect(document.querySelector('.is-revealed')).toBe(document.getElementById(location.hash.slice(1)));

    openTab('Questions to ask');
    fireEvent.click(toEvidence!);
    expect(location.pathname).toBe('/example-org/widget');
    expect(location.hash).toBe(toEvidence!.getAttribute('href'));
    const item = document.getElementById(location.hash.slice(1))!;
    expect(item).toHaveClass('is-revealed');
    expect(item).toHaveFocus();
    expect(item.closest('[role="tabpanel"]')).toBeVisible();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('opens the tab or item named in the address the visitor arrived with', async () => {
    const first = await renderApp('#about-scan');
    expectOpen('about-scan');
    expect(location.hash).toBe('#about-scan');
    first.unmount();

    await renderApp('#pat-pattern-single-drop');
    expectOpen('patterns');
    expect(document.getElementById('pat-pattern-single-drop')).toHaveClass('is-revealed');
  });
});
