/**
 * The finished report, part 2: the tabs (Evidence | Patterns | Questions to ask | About this
 * scan), what the three tabs that start hidden show, deep links (#patterns, #ev-...) and
 * "reveal" (a link to an item opens the item's tab and goes to it).
 * About this scan also holds "What was checked": the full sentences behind the two numbers of
 * the summary card (what each % is of, the sample size, the dates, the tiers, SquashTrace).
 * The Tabs component by itself is covered in tabs.test.tsx.
 */
import { fireEvent, render, screen, within } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CacheStatus, Report } from '../../src/engine/types';
import { App } from '../../src/web/app';
import { BAR_STEPS, barStep } from '../../src/web/report/chart';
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

/** The evidence rows of longReport() that are on the page (ids ev-e0 ... ev-e59), shown or not. */
const evidenceItems = () => Array.from(reportPanel('evidence').querySelectorAll('[id^="ev-e"]'));

/** The "About this scan" section, with its tab open. */
function openScan(): HTMLElement {
  openTab('About this scan');
  return screen.getByRole('region', { name: 'About this scan' });
}

/** One of the two "What was checked" blocks in About this scan. */
const checked = (scan: HTMLElement, name: 'Merged pull requests' | 'Commits') => within(scan).getByRole('group', { name });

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
    expect(within(patterns).getByRole('heading', { level: 2, name: 'Patterns (not counted)' })).toBeInTheDocument();
    // The framing line comes first, as a note.
    const framing = patterns.querySelector('.tabnote')!;
    expect(framing).toHaveClass('note');
    expect(framing).toHaveTextContent('Patterns are context, not proof.');
    expect(patterns).toHaveTextContent('not proof');
    expect(patterns).toHaveTextContent('never change the numbers above');
    for (const name of ['Commits over time', 'Observations', 'Possible internal agents (tier C, unverified)']) {
      expect(within(patterns).getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
    const chart = within(patterns).getByRole('img', { name: /Commits over time/ });
    expect(chart.tagName.toLowerCase()).toBe('svg');
    // The description says what the chart shows, in words.
    expect(chart.querySelector('desc')).toHaveTextContent('6 commits checked, grouped by week');
    expect(chart.querySelector('desc')).toHaveTextContent('3 of them carry declared AI use.');
    // One bar per week with commits (5 of the 6 weeks), 3 of them with declared AI use.
    expect(chart.querySelectorAll('rect.chart-total')).toHaveLength(5);
    expect(chart.querySelectorAll('rect.chart-declared')).toHaveLength(3);
    expect(chart.querySelectorAll('g.chart-bar')).toHaveLength(6);
    expect(chart.querySelector('rect.chart-nodata')).toBeNull();
    // Shapes are styled by the stylesheet only: no colour attributes, no style strings.
    for (const shape of chart.querySelectorAll('rect, line')) {
      expect(shape).not.toHaveAttribute('fill');
      expect(shape).not.toHaveAttribute('stroke');
    }
    // The legend says what the two kinds of bar mean, without calling the rest anyone's own work.
    expect(patterns).toHaveTextContent('Commits with declared AI use');
    expect(patterns).toHaveTextContent('No declaration found (not proof of anything)');
    expect(patterns).not.toHaveTextContent('No pull request data for this period');
    expect(within(patterns).getByText('Show the chart as a table').tagName.toLowerCase()).toBe('summary');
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
    expect(tierC!.closest('ol')).toHaveClass('evidence');
    expect(patterns).toHaveTextContent('These are listed so you can look, but they are never counted.');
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
      expect(item).toHaveTextContent(p.description);
      for (const d of p.data) {
        expect(within(item).getByText(d.label).tagName.toLowerCase()).toBe('dt');
        expect(item).toHaveTextContent(`${d.label}${d.value}`);
      }
      const links = within(item).getAllByRole('link');
      expect(links.map((l) => l.getAttribute('href'))).toEqual(p.links.map((l) => l.url));
      for (const l of links) expect(l.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    }
    // All the observations are rows of one list.
    const list = document.getElementById(`pat-${report.patterns[0]!.id}`)!.parentElement!;
    expect(list.tagName.toLowerCase()).toBe('ul');
    expect(within(list).getAllByRole('heading', { level: 4 })).toHaveLength(report.patterns.length);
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
    expect(reportPanel('patterns').querySelectorAll('rect.chart-nodata')).toHaveLength(1);
    expect(screen.getByText(/No pull request data for this period/)).toBeVisible();
    // The label on the drawing is decoration: the legend line above is the text for everyone.
    expect(screen.getByText('no pull request data')).toHaveAttribute('aria-hidden', 'true');
  });

  it('says so when the pull request list could not be fetched at all', async () => {
    const report = sampleReport();
    report.series.prCoverage = { kind: 'none' };
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    expect(reportPanel('patterns')).toHaveTextContent('squash-merged work could not be credited anywhere on this chart');
    expect(reportPanel('patterns').querySelector('rect.chart-nodata')).toBeNull();
  });

  it('says so when there are no commits to chart', async () => {
    const report = sampleReport();
    report.series.buckets = [];
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    expect(patterns).toHaveTextContent('No commits to chart.');
    expect(within(patterns).queryByRole('img')).toBeNull();
  });

  it('lets a long chart scroll sideways inside a box that the keyboard can reach', async () => {
    const report = sampleReport();
    report.series.interval = 'day';
    report.series.buckets = Array.from({ length: 60 }, (_, i) => ({
      start: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
      total: 1 + (i % 4),
      declared: i % 2,
    }));
    renderReady(report);
    await reportReady();
    openTab('Patterns');
    const patterns = screen.getByRole('region', { name: 'Patterns (not counted)' });
    const chart = within(patterns).getByRole('img', { name: /Commits over time/ });
    expect(chart.querySelectorAll('rect.chart-total')).toHaveLength(60);
    const box = within(patterns).getByRole('group', { name: /scrolls sideways/ });
    expect(box).toContainElement(chart);
    expect(box).toHaveAttribute('tabindex', '0');
    expect(within(within(patterns).getByRole('table', { name: 'Commits over time' })).getAllByRole('row')).toHaveLength(1 + 60);
  });

  it('does not make a short chart a stop for the Tab key', async () => {
    renderReady();
    await reportReady();
    openTab('Patterns');
    const chart = screen.getByRole('img', { name: /Commits over time/ });
    expect(chart.closest('[tabindex]')).toBe(reportPanel('patterns'));
  });
});

describe('barStep', () => {
  it('gives every bar of a short chart its own step', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => barStep(i, 6))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(barStep(BAR_STEPS, BAR_STEPS + 1)).toBe(BAR_STEPS);
  });

  it('spreads a long chart over the same steps, left to right, so the last bar never waits longer', () => {
    for (const count of [14, 60, 100, 500]) {
      const steps = Array.from({ length: count }, (_, i) => barStep(i, count));
      expect(steps[0]).toBe(0);
      expect(steps[count - 1]).toBe(BAR_STEPS);
      expect(Math.max(...steps)).toBe(BAR_STEPS);
      for (let i = 1; i < count; i++) expect(steps[i]!).toBeGreaterThanOrEqual(steps[i - 1]!);
      for (const s of steps) expect(Number.isInteger(s)).toBe(true);
    }
  });
});

describe('ReportPage: questions tab', () => {
  it('shows questions to ask with links to what prompted them', async () => {
    renderReady();
    await reportReady();
    openTab('Questions to ask');
    const q = screen.getByRole('region', { name: 'Questions to ask' });
    expect(reportPanel('questions')).toContainElement(q);
    expect(within(q).getByRole('heading', { level: 2, name: 'Questions to ask' })).toBeInTheDocument();
    // The framing line comes first, as a note.
    const framing = q.querySelector('.tabnote')!;
    expect(framing).toHaveClass('note');
    expect(framing).toHaveTextContent('For reviewers, teachers and interviewers: prompts for a conversation, not verdicts.');
    expect(framing).toHaveTextContent('Using AI tools is not wrong, and these questions assume nothing about any person.');
    expect(q).toHaveTextContent('not verdicts');
    expect(q).toHaveTextContent('Which parts did the tool help with');
    // One list item per question, each saying what it is based on.
    const items = within(q).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Pull request #2 says AI assistance was used.');
    expect(items[0]).toHaveTextContent('Based on: Pull request #2: Fix pagination');
    expect(items[1]).toHaveTextContent('Based on: 4 commits within 3 hours');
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
    expect(q).toHaveTextContent('not verdicts');
    expect(within(q).queryByRole('listitem')).toBeNull();
    expect(within(q).queryByRole('link')).toBeNull();
  });

  it('lists everything a question is based on, and leaves out what is not in the report', async () => {
    const report = sampleReport();
    report.questions = [
      {
        id: 'q-two',
        text: 'About both?',
        basis: { patternIds: ['pat-burst-1', 'pat-not-in-this-report'], evidenceIds: ['p2-declaration', 'not-in-this-report'] },
      },
      { id: 'q-none', text: 'About nothing here?', basis: { patternIds: [], evidenceIds: ['not-in-this-report'] } },
    ];
    renderReady(report);
    await reportReady();
    openTab('Questions to ask');
    const [both, none] = within(screen.getByRole('region', { name: 'Questions to ask' })).getAllByRole('listitem');
    expect(within(both!).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['#ev-p2-declaration', '#pat-pat-burst-1']);
    expect(both).toHaveTextContent('Based on: Pull request #2: Fix pagination; 4 commits within 3 hours');
    expect(none).toHaveTextContent('About nothing here?');
    expect(none).not.toHaveTextContent('Based on');
    expect(within(none!).queryByRole('link')).toBeNull();
  });
});

describe('ReportPage: about this scan tab', () => {
  it('shows scan warnings, the rename and the cache status', async () => {
    const report = sampleReport();
    report.source.limits.warnings = ['pr_commits_partial', 'some_future_code'];
    renderReady(report, { 'X-Provably-Cache': 'hit' });
    await reportReady();
    // The rename note is part of the header, above the tabs.
    const rename = screen.getByText(/You asked for/);
    expect(rename).toHaveTextContent('Example-Org/widget-old');
    expect(rename.closest('[role="tabpanel"]')).toBeNull();

    const scan = openScan();
    expect(reportPanel('about-scan')).toContainElement(scan);
    expect(within(scan).getByRole('heading', { level: 2, name: 'About this scan' })).toBeInTheDocument();
    expect(scan).toHaveTextContent('SquashTrace may have missed');
    expect(scan).toHaveTextContent('some_future_code');
    expect(scan).toHaveTextContent('a saved copy');
    expect(rename).toBeVisible();
    // Each warning is a note of its own with an info mark, after the plain scan details.
    const warnings = within(within(scan).getByRole('list', { name: 'Missing or partial data' })).getAllByRole('listitem');
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toHaveTextContent("Some pull requests' own commits could not be fetched, so SquashTrace may have missed declarations inside them.");
    expect(warnings[1]).toHaveTextContent('Part of the data is incomplete (some_future_code).');
    for (const w of warnings) {
      expect(w).toHaveClass('note');
      expect(w.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('has no warnings list when nothing is missing', async () => {
    renderReady();
    await reportReady();
    const scan = openScan();
    expect(within(scan).queryByRole('list', { name: 'Missing or partial data' })).toBeNull();
  });

  it('shows a note for every warning code', async () => {
    const report = sampleReport();
    report.source.limits.warnings = [
      'prs_unavailable',
      'pr_commits_partial',
      'root_commit_unavailable',
      'files_unavailable',
      'commits_partial',
      'stats_unavailable',
      'size_capped',
      'total_unknown',
    ];
    renderReady(report);
    await reportReady();
    const scan = openScan();
    const warnings = within(within(scan).getByRole('list', { name: 'Missing or partial data' })).getAllByRole('listitem');
    expect(warnings).toHaveLength(8);
    for (const w of warnings) expect(w).not.toHaveTextContent('Part of the data is incomplete');
  });

  it('is laid out as: what was checked, the scan details, then the By tool table', async () => {
    renderReady();
    await reportReady();
    const scan = openScan();
    expect(within(scan).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['What was checked', 'Scan details', 'By tool']);
    // Merged pull requests first, then commits: the same order as the summary card.
    expect(within(scan).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Merged pull requests', 'Commits']);
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const prs = checked(scan, 'Merged pull requests');
    const commits = checked(scan, 'Commits');
    const details = within(scan).getByRole('heading', { level: 3, name: 'Scan details' });
    expect(follows(within(scan).getByRole('heading', { level: 3, name: 'What was checked' }), prs)).toBe(true);
    expect(follows(prs, commits)).toBe(true);
    expect(follows(commits, details)).toBe(true);
    expect(follows(details, within(scan).getByText(/^Data fetched from GitHub on/))).toBe(true);
  });

  it('says what each number in the summary is of, with the sample size, the totals and the dates', async () => {
    renderReady();
    await reportReady();
    const scan = openScan();
    const commits = checked(scan, 'Commits');
    expect(commits).toHaveTextContent('3 of all 6 commits on main carry declared AI use.');
    expect(commits).toHaveTextContent('The repo has 6 commits in total; all of them were checked.');
    expect(commits).toHaveTextContent('Commit dates: 1 Oct 2026 to 30 Nov 2026.');
    expect(commits).toHaveTextContent("3 with a tool's own signature (tier A), 0 declared by a person only (tier B).");
    expect(commits).toHaveTextContent('1 found only through SquashTrace (pull request data).');

    const prs = checked(scan, 'Merged pull requests');
    expect(prs).toHaveTextContent('2 of all 3 merged pull requests into main (by creation date) carry declared AI use.');
    expect(prs).toHaveTextContent('The repo has 3 merged pull requests in total; all of them were checked.');
    expect(prs).toHaveTextContent('Merge dates: 10 Nov 2026 to 30 Nov 2026.');
    expect(prs).toHaveTextContent("2 with a tool's own signature (tier A), 0 declared by a person only (tier B).");
    expect(prs).toHaveTextContent('1 found only through SquashTrace (pull request data).');
  });

  it('notes truncation and the total when only the latest items were checked', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, sampleSize: 500, total: 12345, truncated: true, declared: 4, percentFloor: 0 };
    report.headline.prs = { ...report.headline.prs, total: null, truncated: true };
    renderReady(report);
    await reportReady();
    const scan = openScan();
    const commits = checked(scan, 'Commits');
    expect(commits).toHaveTextContent('4 of the latest 500 commits on main carry declared AI use.');
    expect(commits).toHaveTextContent('The repo has 12,345 commits in total. Only the latest 500 were checked');
    const prs = checked(scan, 'Merged pull requests');
    expect(prs).toHaveTextContent('2 of the latest 3 merged pull requests into main (by creation date) carry declared AI use.');
    expect(prs).toHaveTextContent('GitHub could not say how many merged pull requests the repo has in total.');
  });

  it('says that nothing was found for zero, and that there was nothing to check for an empty sample', async () => {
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
    await reportReady();
    const scan = openScan();
    const commits = checked(scan, 'Commits');
    expect(commits).toHaveTextContent('No declared AI use was found in all 6 commits on main.');
    expect(commits).toHaveTextContent('The repo has 6 commits in total; all of them were checked.');
    expect(commits).not.toHaveTextContent('0%');
    // No tier or SquashTrace sentence when nothing was declared.
    expect(commits).not.toHaveTextContent('tier A');
    expect(within(commits).queryByRole('link')).toBeNull();
    const prs = checked(scan, 'Merged pull requests');
    expect(prs).toHaveTextContent('There were no merged pull requests to check.');
    expect(prs).not.toHaveTextContent('in total');
    expect(prs).not.toHaveTextContent('Merge dates');
    expect(prs).not.toHaveTextContent('tier A');
  });

  it('leaves out the SquashTrace sentence when nothing was found only that way', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, viaSquashTrace: 0 };
    renderReady(report);
    await reportReady();
    const scan = openScan();
    const commits = checked(scan, 'Commits');
    expect(commits).toHaveTextContent("3 with a tool's own signature (tier A), 0 declared by a person only (tier B).");
    expect(commits).not.toHaveTextContent('SquashTrace');
    expect(within(checked(scan, 'Merged pull requests')).getByRole('link', { name: 'SquashTrace' })).toBeInTheDocument();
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
    renderReady(report, { 'X-Provably-Cache': 'bypass' });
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
    const notes = within(scan).getByText(/^Limits: up to/);
    expect(notes.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tools).toHaveTextContent('these rows can overlap');
    const table = within(tools).getByRole('table');
    // On a phone the table scrolls sideways by itself, inside a box that the keyboard can reach.
    const box = table.closest('.table-wrap')!;
    expect(box).toHaveAttribute('tabindex', '0');
    expect(within(tools).getByRole('group', { name: 'By tool' })).toBe(box);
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
    const ownClasses = document.getElementById('ev-p2-declaration')!.className;
    expect(ownClasses).not.toContain('is-revealed');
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
    // Only the highlight went: the row keeps its own classes.
    expect(item.className).toBe(ownClasses);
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

  it('opens the Evidence tab from the SquashTrace link in About this scan', async () => {
    renderReady();
    await reportReady();
    const link = within(checked(openScan(), 'Commits')).getByRole('link', { name: 'SquashTrace' });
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
