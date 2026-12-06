/**
 * The finished report, part 1: what is always on the page (the page head with "Get badge" and
 * "Share report", the summary card, the "can't detect" note) and the Evidence tab, which is the
 * one open at first.
 * The other tabs (with the full sentences behind the two numbers, in About this scan), deep
 * links and "reveal" are in report-tabs.test.tsx; loading and errors are in
 * report-states.test.tsx.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Headline } from '../../src/engine/types';
import { formatDateRange, readingSentence, sampleText, spanRange, timeAgo } from '../../src/web/report/format';
import { CANNOT_DETECT_TEXT, badgeMarkdown } from '../../src/web/report/report-view';
import {
  FORBIDDEN_WORDING,
  ORIGIN,
  REPO,
  creditValue,
  openBadgePanel,
  openTab,
  renderReady,
  reportPanel,
  reportReady,
  sampleReport,
  summaryCard,
} from './helpers';

const REPORT_URL = 'https://provably.example/example-org/widget';
const BADGE_MARKDOWN =
  '[![Provably report](https://img.shields.io/endpoint?url=https%3A%2F%2Fprovably.example%2Fbadge%2Fexample-org%2Fwidget)](https://provably.example/example-org/widget)';

/** Give the page a clipboard: one that works, or one that refuses like a browser without permission. */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe('ReportPage: page head', () => {
  it('names the repo, says when it was scanned and links to it on GitHub', async () => {
    const report = sampleReport();
    // The sample scan was fetched on 1 Dec 2026 at 12:00 UTC.
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T14:05:00Z'));
    renderReady(report);
    await reportReady();
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New search' })).toHaveAttribute('href', '/');

    const link = screen.getByRole('link', { name: 'View on GitHub: example-org/widget' });
    expect(link).toHaveAttribute('href', 'https://github.com/example-org/widget');
    const meta = link.parentElement!;
    expect(meta).toHaveTextContent('Scanned 2 hours ago');
    const time = meta.querySelector('time')!;
    expect(time).toHaveTextContent('2 hours ago');
    expect(time).toHaveAttribute('datetime', report.source.fetchedAt);
    // The full date and time is one hover away.
    expect(time.getAttribute('title')).toContain('1 Dec 2026');
    expect(meta).toHaveTextContent('Default branch main');
    expect(meta).not.toHaveTextContent('Fork');
    expect(meta).not.toHaveTextContent('Archived');
    expect(meta.closest('[role="tabpanel"]')).toBeNull();
  });

  it('tags forks and archived repos', async () => {
    const report = sampleReport();
    report.repo.isFork = true;
    report.repo.isArchived = true;
    renderReady(report);
    await reportReady();
    const meta = screen.getByRole('link', { name: 'View on GitHub: example-org/widget' }).parentElement!;
    expect(within(meta).getByText('Fork')).toHaveClass('tag');
    expect(within(meta).getByText('Archived')).toHaveClass('tag');
  });

  it('leaves the branch out when the repo has none, and never links anywhere but GitHub', async () => {
    const report = sampleReport();
    report.repo.defaultBranch = null;
    report.repo.url = 'https://example.com/not-github' as never;
    renderReady(report);
    await reportReady();
    const head = screen.getByRole('heading', { level: 1 }).closest('header')!;
    expect(head).not.toHaveTextContent('Default branch');
    expect(within(head).queryByRole('link')).toBeNull();
    expect(head).toHaveTextContent('no valid GitHub link');
  });

  it('says so, under the head, when GitHub knows the repo under another name', async () => {
    renderReady();
    await reportReady();
    const note = screen.getByText(/You asked for/);
    expect(note).toHaveClass('note');
    expect(note).toHaveTextContent(
      'You asked for Example-Org/widget-old. GitHub now calls this repo example-org/widget, so this report is for example-org/widget.',
    );
    expect(within(note).getByRole('link', { name: 'example-org/widget' })).toHaveAttribute('href', '/example-org/widget');
    expect(note.closest('[role="tabpanel"]')).toBeNull();
  });

  it('has no rename note when the repo is the one that was asked for', async () => {
    const report = sampleReport();
    report.repo.renamedFrom = null;
    renderReady(report);
    await reportReady();
    expect(screen.queryByText(/You asked for/)).toBeNull();
  });
});

describe('ReportPage: share and badge', () => {
  it('copies the link to the report with "Share report"', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    renderReady();
    await reportReady();
    const share = screen.getByRole('button', { name: 'Share report' });
    expect(share).toHaveClass('btn--blush');
    fireEvent.click(share);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(REPORT_URL));
    // The label swaps to "Copied!" and screen readers are told.
    await waitFor(() => expect(share).toHaveAttribute('data-state', 'copied'));
    expect(within(share).getByText('Copied!')).toBeInTheDocument();
    expect(await screen.findByText('Link copied')).toHaveAttribute('role', 'status');
  });

  it('keeps the badge panel closed until "Get badge" is used', async () => {
    renderReady();
    await reportReady();
    const button = screen.getByRole('button', { name: 'Get badge' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
    expect(panel).not.toBeVisible();
    expect(screen.queryByRole('region', { name: 'Add a badge to your README' })).toBeNull();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();
    expect(screen.getByRole('region', { name: 'Add a badge to your README' })).toBe(panel);
    // Right under the head, above the summary and outside the tabs: not a pop-up.
    expect(panel.closest('[role="tabpanel"]')).toBeNull();
    expect(panel.compareDocumentPosition(summaryCard()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    openTab(/^Patterns/);
    expect(panel).toBeVisible();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();
  });

  it('offers the badge Markdown and the link to the report in fields that can be copied by hand', async () => {
    renderReady();
    await reportReady();
    const panel = openBadgePanel();
    const badge = within(panel).getByLabelText('README badge (Markdown)');
    expect(badge).toHaveValue(BADGE_MARKDOWN);
    expect(badge).toHaveAttribute('readonly');
    const link = within(panel).getByLabelText('Link to this report');
    expect(link).toHaveValue(REPORT_URL);
    expect(link).toHaveAttribute('readonly');
    expect(badgeMarkdown(REPO, ORIGIN)).toBe(BADGE_MARKDOWN);
    expect(badgeMarkdown(REPO, ORIGIN)).toContain('https://img.shields.io/endpoint?url=');
  });

  it('copies the badge Markdown and the link from the panel', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    renderReady();
    await reportReady();
    const panel = openBadgePanel();
    const copyMarkdown = within(panel).getByRole('button', { name: 'Copy Markdown' });
    fireEvent.click(copyMarkdown);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(BADGE_MARKDOWN));
    await waitFor(() => expect(copyMarkdown).toHaveAttribute('data-state', 'copied'));
    expect(within(copyMarkdown).getByText('Copied!')).toBeInTheDocument();
    expect(await within(panel).findByText('Markdown copied')).toHaveAttribute('role', 'status');

    fireEvent.click(within(panel).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(REPORT_URL));
  });

  it('selects the text and says how to copy by hand when the clipboard is not available', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    renderReady();
    await reportReady();
    const panel = openBadgePanel();
    const badge = within(panel).getByLabelText<HTMLInputElement>('README badge (Markdown)');
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy Markdown' }));
    expect(await within(panel).findByText('Press Ctrl+C (or Cmd+C) to copy.')).toHaveAttribute('role', 'status');
    await waitFor(() => expect(badge).toHaveFocus());
    expect(badge.selectionStart).toBe(0);
    expect(badge.selectionEnd).toBe(BADGE_MARKDOWN.length);
  });

  it('says what the badge really shows: the commits number, or "view report"', async () => {
    renderReady();
    await reportReady();
    const panel = openBadgePanel();
    expect(panel).toHaveTextContent('The badge shows the commits number, rounded down (for example "12% AI-declared")');
    expect(panel).toHaveTextContent('or "view report" when the repo is too big to work out on the server');
    expect(panel).toHaveTextContent('It always links to this report.');
    expect(panel).not.toHaveTextContent('never shows a number');
  });
});

describe('ReportPage: summary', () => {
  it('passes the fetched scan to analyze()', async () => {
    const { analyze } = renderReady();
    await reportReady();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0]?.[0].repo.nameWithOwner).toBe('example-org/widget');
  });

  it('shows both readings with what they are a % of, the sample size and the dates', async () => {
    renderReady();
    await reportReady();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits.querySelector('.reading__figure')).toHaveTextContent(/^at least 50%$/);
    expect(commits).toHaveTextContent('declared AI use in commits');
    expect(commits).toHaveTextContent('3 of all 6 · 1 Oct – 30 Nov 2026');

    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs.querySelector('.reading__figure')).toHaveTextContent(/^at least 66%$/);
    expect(prs).toHaveTextContent('declared AI use in merged pull requests');
    expect(prs).toHaveTextContent('2 of all 3 · 10 Nov – 30 Nov 2026');
  });

  it('puts both readings in one summary card, merged pull requests first, and outside the tabs', async () => {
    renderReady();
    await reportReady();
    const summary = screen.getByRole('region', { name: 'Declared AI use' });
    expect(summary).toBe(summaryCard());
    expect(summary).toHaveClass('summary', 'on-slate');
    const readings = within(summary).getAllByRole('region', { name: /^Of / });
    expect(readings.map((r) => within(r).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'Of merged pull requests',
      'Of commits',
    ]);
    expect(summary.closest('[role="tabpanel"]')).toBeNull();
    // Still there whatever tab is open.
    for (const name of [/^Patterns/, /^Questions/, /^About this scan/, /^Evidence/]) {
      openTab(name);
      expect(summary).toBeVisible();
    }
  });

  it('draws a meter as wide as the figure, and labels the rest as unknown', async () => {
    renderReady();
    await reportReady();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    const meter = commits.querySelector<HTMLElement>('.meter')!;
    expect(meter.style.getPropertyValue('--v')).toBe('0.5');
    expect(meter.querySelector('.meter__fill')).not.toBeNull();
    // The drawing is decoration; the words say what the dashed part means.
    expect(meter.querySelector('.meter__track')).toHaveAttribute('aria-hidden', 'true');
    expect(within(meter).getByText('Not declared, so unknown')).toBeVisible();

    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs.querySelector<HTMLElement>('.meter')!.style.getPropertyValue('--v')).toBe('0.66');
  });

  it('has no "unknown" part on the meter when every item carries a declaration', async () => {
    const report = sampleReport();
    report.headline.prs = { ...report.headline.prs, declared: 3, percentFloor: 100 };
    renderReady(report);
    await reportReady();
    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs.querySelector('.reading__figure')).toHaveTextContent(/^at least 100%$/);
    expect(prs.querySelector<HTMLElement>('.meter')!.style.getPropertyValue('--v')).toBe('1');
    expect(prs.querySelector('.meter__dash')).toBeNull();
    expect(prs).not.toHaveTextContent('Not declared, so unknown');
  });

  it('says "of the latest N" with thousands separators when only the latest items were checked', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, sampleSize: 12345, total: 99999, truncated: true, declared: 4, percentFloor: 0 };
    report.headline.prs = { ...report.headline.prs, sampleSize: 200, total: null, truncated: true, declared: 62, percentFloor: 31 };
    renderReady(report);
    await reportReady();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits.querySelector('.reading__figure')).toHaveTextContent(/^Under 1%$/);
    expect(commits).not.toHaveTextContent('at least');
    expect(commits).toHaveTextContent('declared AI use in commits');
    expect(commits).toHaveTextContent('4 of the latest 12,345 · 1 Oct – 30 Nov 2026');
    // Something was found, so the meter shows a small blush mark.
    expect(commits.querySelector('.meter__fill')).not.toBeNull();
    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs.querySelector('.reading__figure')).toHaveTextContent(/^at least 31%$/);
    expect(prs).toHaveTextContent('62 of the latest 200');
  });

  it('says "None" for zero and "No data" for an empty sample, never "0%"', async () => {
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
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits.querySelector('.reading__figure')).toHaveTextContent(/^None$/);
    expect(commits).toHaveTextContent('declared AI use found in commits');
    expect(commits).toHaveTextContent('0 of all 6');
    expect(commits).not.toHaveTextContent('0%');
    expect(commits).not.toHaveTextContent('at least');
    // Nothing declared: no blush on the meter, all of it unknown.
    expect(commits.querySelector('.meter__fill')).toBeNull();
    expect(commits).toHaveTextContent('Not declared, so unknown');

    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs.querySelector('.reading__figure')).toHaveTextContent(/^No data$/);
    expect(prs).toHaveTextContent('There were no merged pull requests to check.');
    expect(prs).not.toHaveTextContent('0%');
    expect(prs.querySelector('.meter')).toBeNull();
  });

  it('lists the tools found in the history, not the ones known only from a config file', async () => {
    renderReady();
    await reportReady();
    const tools = creditValue('Tools found');
    expect(Array.from(tools.querySelectorAll('.tool')).map((t) => t.textContent)).toEqual([
      'Claude',
      'Devin',
      'Cursor',
      'Not named (declared by a person)',
    ]);
  });

  it('says "None" when no tool was found', async () => {
    const report = sampleReport();
    report.tools = [];
    renderReady(report);
    await reportReady();
    expect(creditValue('Tools found')).toHaveTextContent(/^None$/);
  });

  it('says how many items only SquashTrace found, with a link that opens the explanation', async () => {
    renderReady();
    await reportReady();
    const credit = creditValue('Found by SquashTrace');
    expect(credit).toHaveTextContent('2 items were only in pull request data.');
    expect(credit).toHaveTextContent('Squash merges can drop the AI credit from the main branch.');
    const link = within(credit).getByRole('link', { name: 'What is SquashTrace?' });
    expect(link).toHaveAttribute('href', '#squashtrace-help');

    openTab(/^Patterns/);
    // The click is handled here (default prevented): the explanation is in a panel that is not open.
    expect(fireEvent.click(link)).toBe(false);
    expect(screen.getByRole('tab', { name: /^Evidence/ })).toHaveAttribute('aria-selected', 'true');
    const help = document.getElementById('squashtrace-help')!;
    expect(help).toHaveClass('is-revealed');
    expect(help).toHaveFocus();
  });

  it('counts one SquashTrace item as one, and says so when there are none', async () => {
    const one = sampleReport();
    one.evidence = one.evidence.filter((e) => e.id !== 'p2-c-b000001-author');
    const first = renderReady(one);
    await reportReady();
    expect(creditValue('Found by SquashTrace')).toHaveTextContent('1 item was only in pull request data.');
    first.unmount();

    const none = sampleReport();
    none.evidence = none.evidence.filter((e) => !e.squashTrace);
    renderReady(none);
    await reportReady();
    const credit = creditValue('Found by SquashTrace');
    expect(credit).toHaveTextContent(/^Nothing that only pull request data showed\.$/);
    expect(within(credit).queryByRole('link')).toBeNull();
  });

  it('links the AI tool config files and says they are not counted', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    const credit = creditValue('Also in the repo');
    expect(credit).toHaveTextContent('CLAUDE.md, .github/copilot-instructions.md. Shown, not counted.');
    expect(within(credit).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(report.repoEvidence.map((e) => e.url));
  });

  it('leaves "Also in the repo" out when there are no config files', async () => {
    const report = sampleReport();
    report.repoEvidence = [];
    renderReady(report);
    await reportReady();
    expect(within(summaryCard()).queryByText('Also in the repo')).toBeNull();
    expect(within(summaryCard()).getByText('Tools found')).toBeInTheDocument();
  });
});

describe("ReportPage: what this can't detect", () => {
  const cantNote = () => screen.getByRole('complementary', { name: "What this can't detect" });

  it('always shows the note, even without engine notes', async () => {
    const report = sampleReport();
    report.notes = [];
    renderReady(report);
    await reportReady();
    const note = cantNote();
    expect(note).toHaveTextContent('AI use that nobody declared');
    for (const text of CANNOT_DETECT_TEXT) expect(note).toHaveTextContent(text);
    expect(note).toHaveTextContent('So the real amount of AI use may be higher than shown.');
    expect(within(note).getByRole('link', { name: 'How Provably works' })).toHaveAttribute('href', '/about');
    // The first point is the sentence everyone sees; the other two are in the list.
    expect(note.querySelector('.cant__main')).toHaveTextContent(CANNOT_DETECT_TEXT[0]!);
    expect(Array.from(note.querySelectorAll('li')).map((li) => li.textContent?.trim())).toEqual(CANNOT_DETECT_TEXT.slice(1));
    expect(note.querySelector('summary')).toHaveTextContent("2 more things this can't detect");
  });

  it("shows the engine's own note first, then the fixed ones", async () => {
    renderReady();
    await reportReady();
    const note = cantNote();
    const main = note.querySelector('.cant__main')!;
    expect(main).toHaveTextContent('Undeclared AI use leaves no trace in commits or pull requests');
    expect(main).toHaveTextContent('So the real amount of AI use may be higher than shown.');
    expect(main).toBeVisible();
    const items = Array.from(note.querySelectorAll('li'));
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(CANNOT_DETECT_TEXT[1]!);
    expect(items[1]).toHaveTextContent(CANNOT_DETECT_TEXT[2]!);
    // The engine said the first point itself, so the fixed first sentence is not repeated.
    expect(note).not.toHaveTextContent('AI use that nobody declared');
  });

  it('links to the source of an engine note, only when it is on GitHub', async () => {
    const report = sampleReport();
    report.notes = [
      { id: 'n1', kind: 'cannot-detect', text: 'First point.', url: 'https://github.com/example-org/widget/commits/main' },
      { id: 'n2', kind: 'cannot-detect', text: 'Second point.', url: 'https://example.com/elsewhere' as never },
    ];
    renderReady(report);
    await reportReady();
    const note = cantNote();
    const sources = within(note).getAllByRole('link', { name: 'Source' });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toHaveAttribute('href', 'https://github.com/example-org/widget/commits/main');
    expect(note.querySelector('summary')).toHaveTextContent("3 more things this can't detect");
    expect(Array.from(note.querySelectorAll('li')).map((li) => li.textContent?.trim())).toEqual([
      'Second point.',
      ...CANNOT_DETECT_TEXT.slice(1),
    ]);
  });

  it('stays visible, outside the tabs, whatever tab is open', async () => {
    renderReady();
    await reportReady();
    const note = cantNote();
    expect(note.closest('[role="tabpanel"]')).toBeNull();
    // Tucked under the summary card: it comes straight after it.
    expect(summaryCard().nextElementSibling).toBe(note);
    for (const name of [/^Evidence/, /^Patterns/, /^Questions/, /^About this scan/]) {
      openTab(name);
      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      expect(cantNote()).toBe(note);
      expect(note).toBeVisible();
    }
  });
});

describe('ReportPage: evidence tab', () => {
  const evidenceSection = () => screen.getByRole('region', { name: /^Evidence/ });
  /** The rows of the evidence list (the list has nothing else in it). */
  const rows = () => Array.from(evidenceSection().querySelectorAll<HTMLElement>('ol.evidence > li'));

  it('is the tab open at first', async () => {
    renderReady();
    await reportReady();
    expect(screen.getByRole('tab', { name: /^Evidence/ })).toHaveAttribute('aria-selected', 'true');
    expect(reportPanel('evidence')).toBeVisible();
    expect(reportPanel('evidence')).toContainElement(evidenceSection());
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (6)' })).toBeInTheDocument();
  });

  it('opens with how to read the list and a key to the two kinds of node', async () => {
    renderReady();
    await reportReady();
    const section = evidenceSection();
    expect(section).toHaveTextContent('6 items, newest first. Every item links to its proof on GitHub.');
    expect(section).toHaveTextContent("Tier A is an AI tool's own signature. Tier B is a person saying AI was used.");
    const key = section.querySelector<HTMLElement>('.key')!;
    expect(within(key).getByText('Found on the main branch').querySelector('.rail-node--main')).not.toBeNull();
    expect(within(key).getByText('Found only in pull request data (SquashTrace)').querySelector('.rail-node--squash')).not.toBeNull();
    // The drawings are decoration: the words carry the meaning.
    for (const node of section.querySelectorAll('svg')) expect(node).toHaveAttribute('aria-hidden', 'true');
  });

  it('lists every evidence item with tier, tool, kind, source, snippet, date, what it counts for and a GitHub link', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    const section = evidenceSection();
    // One list on one white surface; every list item in the section is an evidence row.
    const list = section.querySelector('ol.evidence')!;
    expect(list).toHaveClass('panel');
    expect(section.querySelectorAll('ol')).toHaveLength(1);
    const items = within(section).getAllByRole('listitem');
    expect(items).toEqual(rows());
    expect(items).toHaveLength(report.evidence.length);
    for (const [i, item] of items.entries()) {
      const e = report.evidence[i]!;
      expect(item).toHaveAttribute('id', `ev-${e.id}`);
      expect(item).toHaveClass('ev');
      // Focusable from code (links elsewhere in the report go to an item), not with the Tab key.
      expect(item).toHaveAttribute('tabindex', '-1');
      expect(item).toHaveTextContent(`Tier ${e.tier}`);
      expect(item.querySelector('blockquote')).toHaveTextContent(e.snippet);
      // The row hangs on the branch line by its node.
      expect(item.querySelector('.ev__node .rail-node')).toHaveClass(e.squashTrace ? 'rail-node--squash' : 'rail-node--main');
      const link = within(item).getByRole('link', { name: /^View on GitHub: / });
      expect(link).toHaveAttribute('href', e.url);
      expect(link.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    }
    const first = items[0]!;
    expect(first.querySelector('.tool')).toHaveTextContent(/^Claude$/);
    expect(first).toHaveTextContent('Claude AI co-author line');
    expect(first).toHaveTextContent('Commit a000000: Add search box (#1)');
    expect(first).toHaveTextContent("Commit on the default branch. Counted in both numbers. Tier A: the tool's own signature.");
    expect(within(first).getByText('10 Nov 2026')).toHaveAttribute('datetime', '2026-11-10T12:00:00Z');
    expect(within(first).getByRole('link', { name: 'View on GitHub: Commit a000000: Add search box (#1)' })).toBeInTheDocument();
    // A pull request's author.
    expect(items[2]!).toHaveTextContent('Devin Pull request opened by an AI agent');
    expect(items[2]!).toHaveTextContent('Pull request #1: Add search box');
    expect(items[2]!).toHaveTextContent('Pull request author. Counted in both numbers.');
    // Tier B: a person declared it, without naming a tool.
    expect(items[3]!).toHaveTextContent('Not named (declared by a person) Declaration of AI use');
    expect(items[3]!).toHaveTextContent('Pull request description. Counted in both numbers. Tier B: a person declared it.');
    // A commit inside a pull request.
    expect(items[4]!).toHaveTextContent('Pull request #2: Fix pagination (commit b000000)');
    expect(items[4]!).toHaveTextContent('Commit inside a pull request.');
    // Outside the sample: shown, but says it does not count.
    expect(items[5]!).toHaveTextContent('Not counted: outside the commits and pull requests checked');
  });

  it('says so when there is no evidence', async () => {
    const report = sampleReport();
    report.evidence = [];
    renderReady(report);
    await reportReady();
    const section = evidenceSection();
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (0)' })).toBeInTheDocument();
    expect(section).toHaveTextContent('No declared AI use was found in the commits and pull requests checked.');
    expect(within(section).queryByRole('listitem')).toBeNull();
    expect(section.querySelector('.key')).toBeNull();
    expect(section).not.toHaveTextContent('newest first');
    expect(document.getElementById('squashtrace-help')).toBeNull();
  });

  it('labels and explains SquashTrace recoveries', async () => {
    renderReady();
    await reportReady();
    const item = document.getElementById('ev-p2-declaration')!;
    const tag = within(item).getByText('SquashTrace');
    expect(tag).toHaveClass('tag', 'tag--mist');
    expect(tag.querySelector('.rail-node--squash')).not.toBeNull();
    expect(item).toHaveTextContent('Found only in pull request data. The commits this pull request put on the default branch carry no AI declaration of their own');
    const help = document.getElementById('squashtrace-help')!;
    expect(help).toHaveClass('note');
    expect(help).toHaveAttribute('tabindex', '-1');
    expect(help).toHaveTextContent('squash-merged');
    expect(reportPanel('evidence')).toContainElement(help);
    const onMain = document.getElementById('ev-c-a000003-co-author')!;
    expect(onMain).not.toHaveTextContent('Found only in pull request data');
    expect(within(onMain).queryByText('SquashTrace')).toBeNull();
  });

  it('leaves SquashTrace out of the key and gives no explanation when nothing was found that way', async () => {
    const report = sampleReport();
    report.evidence = report.evidence.filter((e) => !e.squashTrace);
    renderReady(report);
    await reportReady();
    const key = evidenceSection().querySelector('.key')!;
    expect(key).toHaveTextContent('Found on the main branch');
    expect(key).not.toHaveTextContent('SquashTrace');
    expect(document.getElementById('squashtrace-help')).toBeNull();
  });

  it('shows repo config files as not counted, each with a link', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    const files = screen.getByRole('region', { name: 'AI tool config files (shown, not counted)' });
    expect(reportPanel('evidence')).toContainElement(files);
    // After the evidence list, as a block of its own.
    expect(evidenceSection().compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidenceSection()).not.toContainElement(files);
    expect(files).toHaveTextContent('CLAUDE.md');
    expect(files).toHaveTextContent('.github/copilot-instructions.md');
    expect(files).toHaveTextContent('never change a number');
    const links = within(files).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const l of links) expect(l.getAttribute('href')).toMatch(/^https:\/\/github\.com\/example-org\/widget\/blob\//);
    expect(links[0]).toHaveAccessibleName('View file on GitHub: CLAUDE.md');
    for (const e of report.repoEvidence) {
      const item = document.getElementById(`ev-${e.id}`)!;
      expect(files).toContainElement(item);
      expect(item).toHaveAttribute('tabindex', '-1');
    }
  });

  it('says so when the repo has no config files', async () => {
    const report = sampleReport();
    report.repoEvidence = [];
    renderReady(report);
    await reportReady();
    const files = screen.getByRole('region', { name: 'AI tool config files (shown, not counted)' });
    expect(files).toHaveTextContent('No AI tool config files');
    expect(within(files).queryByRole('link')).toBeNull();
  });

  it('shows the first 8 items of a long evidence list, then all of them on "Show all"', async () => {
    const report = sampleReport();
    const base = report.evidence[0]!;
    report.evidence = Array.from({ length: 60 }, (_, i) => ({ ...base, id: `e${i}` }));
    renderReady(report);
    await reportReady();
    const section = evidenceSection();
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (60)' })).toBeInTheDocument();
    expect(section).toHaveTextContent('60 items, newest first.');
    expect(rows()).toHaveLength(8);
    expect(document.getElementById('ev-e7')).not.toBeNull();
    expect(document.getElementById('ev-e8')).toBeNull();
    expect(section).toHaveTextContent('Showing the newest 8');
    fireEvent.click(within(section).getByRole('button', { name: 'Show all 60 items' }));
    expect(rows()).toHaveLength(60);
    expect(within(section).getAllByRole('listitem')).toHaveLength(60);
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull();
    expect(section).not.toHaveTextContent('Showing the newest');
    // The first eight slide in one after the other; the rows "Show all" adds start again from
    // the first step, and no row waits longer than twelve steps.
    const step = (id: string) => document.getElementById(id)!.style.getPropertyValue('--i');
    expect(['ev-e0', 'ev-e7', 'ev-e8', 'ev-e9', 'ev-e59'].map(step)).toEqual(['0', '7', '0', '1', '12']);
  });

  it('writes big counts with thousands separators', async () => {
    const report = sampleReport();
    const base = report.evidence[0]!;
    report.evidence = Array.from({ length: 1200 }, (_, i) => ({ ...base, id: `e${i}` }));
    renderReady(report);
    await reportReady();
    const section = evidenceSection();
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (1,200)' })).toBeInTheDocument();
    expect(section).toHaveTextContent('1,200 items, newest first.');
    expect(within(section).getByRole('button', { name: 'Show all 1,200 items' })).toHaveClass('btn', 'btn--quiet');
    expect(rows()).toHaveLength(8);
  });

  it('has no "Show all" button when everything fits', async () => {
    const report = sampleReport();
    const base = report.evidence[0]!;
    report.evidence = Array.from({ length: 8 }, (_, i) => ({ ...base, id: `e${i}` }));
    renderReady(report);
    await reportReady();
    const section = evidenceSection();
    expect(rows()).toHaveLength(8);
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull();
    expect(section).not.toHaveTextContent('Showing the newest');
  });

  it('never renders a non-GitHub link from report data', async () => {
    const report = sampleReport();
    report.evidence[0] = { ...report.evidence[0]!, url: 'javascript:alert(1)' as never };
    renderReady(report);
    await reportReady();
    const item = document.getElementById('ev-c-a000003-co-author')!;
    expect(within(item).queryByRole('link')).toBeNull();
    expect(item).toHaveTextContent('no valid GitHub link');
  });
});

describe('ReportPage: ready, whole page', () => {
  it('has no accessibility violations', async () => {
    const { container } = renderReady();
    await reportReady();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('has no accessibility violations with the badge panel open', async () => {
    const { container } = renderReady();
    await reportReady();
    openBadgePanel();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('never uses forbidden wording', async () => {
    renderReady();
    await reportReady();
    openBadgePanel();
    expect(document.body.textContent).not.toMatch(FORBIDDEN_WORDING);
  });
});

describe('timeAgo', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const ago = (ms: number) => timeAgo(new Date(now - ms).toISOString(), now);
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  it('says "just now" for under a minute', () => {
    expect(ago(0)).toBe('just now');
    expect(ago(59_000)).toBe('just now');
  });

  it('counts minutes, hours and days, rounded down', () => {
    expect(ago(MINUTE)).toBe('1 minute ago');
    expect(ago(5 * MINUTE + 59_000)).toBe('5 minutes ago');
    expect(ago(59 * MINUTE)).toBe('59 minutes ago');
    expect(ago(HOUR)).toBe('1 hour ago');
    expect(ago(2 * HOUR + 59 * MINUTE)).toBe('2 hours ago');
    expect(ago(23 * HOUR)).toBe('23 hours ago');
    expect(ago(DAY)).toBe('1 day ago');
    expect(ago(3 * DAY + 5 * HOUR)).toBe('3 days ago');
    expect(ago(1500 * DAY)).toBe('1,500 days ago');
  });

  it('says "just now" for a time in the future (clocks differ)', () => {
    expect(ago(-5 * MINUTE)).toBe('just now');
  });

  it('answers "" when there is no date to tell', () => {
    expect(timeAgo('not a date', now)).toBe('');
    expect(timeAgo('', now)).toBe('');
    expect(timeAgo(null, now)).toBe('');
    expect(timeAgo(undefined, now)).toBe('');
  });
});

describe('formatDateRange', () => {
  it('drops the first year when both dates share it', () => {
    expect(formatDateRange('2026-11-04T10:00:00Z', '2026-12-03T09:00:00Z')).toBe('4 Nov – 3 Dec 2026');
    expect(formatDateRange('2026-10-01T09:00:00Z', '2026-10-30T18:00:00Z')).toBe('1 Oct – 30 Oct 2026');
  });

  it('keeps both years when they differ', () => {
    expect(formatDateRange('2025-12-29T10:00:00Z', '2026-12-03T09:00:00Z')).toBe('29 Dec 2025 – 3 Dec 2026');
  });

  it('gives one date when both are on the same day (UTC)', () => {
    expect(formatDateRange('2026-12-03T00:10:00Z', '2026-12-03T23:50:00Z')).toBe('3 Dec 2026');
    // 23:30 in New York on 2 Dec is 3 Dec in UTC.
    expect(formatDateRange('2026-12-02T23:30:00-05:00', '2026-12-03T12:00:00Z')).toBe('3 Dec 2026');
  });

  it('answers null when a date is missing or is not a date', () => {
    expect(formatDateRange(null, '2026-12-03T09:00:00Z')).toBeNull();
    expect(formatDateRange('2026-12-03T09:00:00Z', null)).toBeNull();
    expect(formatDateRange(undefined, undefined)).toBeNull();
    expect(formatDateRange('nonsense', '2026-12-03T09:00:00Z')).toBeNull();
  });
});

describe('the short forms under a figure', () => {
  const headline = (over: Partial<Headline>): Headline => ({ ...sampleReport().headline.commits, ...over });

  it('sampleText says how many of the sample, and whether it is all of them', () => {
    expect(sampleText(headline({ declared: 62, sampleSize: 200, truncated: true }))).toBe('62 of the latest 200');
    expect(sampleText(headline({ declared: 1234, sampleSize: 12345, truncated: true }))).toBe('1,234 of the latest 12,345');
    expect(sampleText(headline({ declared: 3, sampleSize: 6, truncated: false }))).toBe('3 of all 6');
    expect(sampleText(headline({ declared: 0, sampleSize: 1500, truncated: false }))).toBe('0 of all 1,500');
    expect(sampleText(headline({ declared: 1, sampleSize: 1, truncated: false }))).toBe('1 of the only one');
    expect(sampleText(headline({ declared: 0, sampleSize: 1, truncated: false }))).toBe('0 of the only one');
  });

  it('spanRange gives the dates the sample covers', () => {
    expect(spanRange(headline({}))).toBe('1 Oct – 30 Nov 2026');
    expect(spanRange(headline({ span: { oldest: '2026-11-30T08:00:00Z', newest: '2026-11-30T18:00:00Z' } }))).toBe('30 Nov 2026');
    expect(spanRange(headline({ span: { oldest: null, newest: null } }))).toBeNull();
  });

  it('readingSentence always says what the figure is a % of', () => {
    expect(readingSentence('prs', headline({}))).toBe('declared AI use in merged pull requests');
    expect(readingSentence('commits', headline({}))).toBe('declared AI use in commits');
    expect(readingSentence('commits', headline({ declared: 0, percentFloor: 0 }))).toBe('declared AI use found in commits');
    expect(readingSentence('prs', headline({ declared: 0, percentFloor: 0 }))).toBe('declared AI use found in merged pull requests');
    const empty = { declared: 0, sampleSize: 0, percentFloor: null };
    expect(readingSentence('commits', headline(empty))).toBe('There were no commits to check.');
    expect(readingSentence('prs', headline(empty))).toBe('There were no merged pull requests to check.');
  });
});
