/**
 * The finished report, part 1: what is always on the page (header, summary numbers, the
 * "can't detect" note, share) and the Evidence tab, which is the one open at first.
 * The other tabs, deep links and "reveal" are in report-tabs.test.tsx; loading and errors are
 * in report-states.test.tsx.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { CANNOT_DETECT_TEXT, badgeMarkdown } from '../../src/web/report/report-view';
import { FORBIDDEN_WORDING, ORIGIN, REPO, openTab, renderReady, reportPanel, reportReady, sampleReport } from './helpers';

describe('ReportPage: summary', () => {
  it('passes the fetched scan to analyze()', async () => {
    const { analyze } = renderReady();
    await reportReady();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0]?.[0].repo.nameWithOwner).toBe('example-org/widget');
  });

  it('shows both headlines with what they are a % of and the sample size', async () => {
    renderReady();
    await reportReady();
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

  it('puts both headlines in one summary, merged pull requests first, and outside the tabs', async () => {
    renderReady();
    await reportReady();
    const summary = screen.getByRole('region', { name: 'Declared AI use' });
    const cards = within(summary).getAllByRole('region', { name: /^Of / });
    expect(cards.map((c) => within(c).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'Of merged pull requests',
      'Of commits',
    ]);
    expect(summary).toHaveTextContent('These numbers count only declared AI use, each backed by a link below.');
    expect(summary).toHaveTextContent('That is not proof that no AI was used.');
    expect(summary.closest('[role="tabpanel"]')).toBeNull();
    // Still there whatever tab is open.
    for (const name of [/^Patterns/, /^Questions/, /^About this scan/, /^Evidence/]) {
      openTab(name);
      expect(summary).toBeVisible();
    }
  });

  it('notes truncation and the total when only the latest items were checked', async () => {
    const report = sampleReport();
    report.headline.commits = { ...report.headline.commits, sampleSize: 500, total: 12345, truncated: true, declared: 4, percentFloor: 0 };
    report.headline.prs = { ...report.headline.prs, total: null, truncated: true };
    renderReady(report);
    await reportReady();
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
    await reportReady();
    const commits = screen.getByRole('region', { name: 'Of commits' });
    expect(commits).toHaveTextContent('None declared AI use found');
    expect(commits).toHaveTextContent('No declared AI use was found in all 6 commits on main.');
    expect(commits).not.toHaveTextContent('0%');
    const prs = screen.getByRole('region', { name: 'Of merged pull requests' });
    expect(prs).toHaveTextContent('No data');
    expect(prs).toHaveTextContent('There were no merged pull requests to check.');
  });

  it('links to the repo on GitHub and names its default branch', async () => {
    const report = sampleReport();
    report.repo.isFork = true;
    report.repo.isArchived = true;
    renderReady(report);
    await reportReady();
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'example-org/widget on GitHub' });
    expect(link).toHaveAttribute('href', 'https://github.com/example-org/widget');
    const intro = link.closest('.repo-intro')!;
    expect(intro).toHaveTextContent('default branch main');
    expect(intro).toHaveTextContent('Fork');
    expect(intro).toHaveTextContent('Archived');
    expect(intro.closest('[role="tabpanel"]')).toBeNull();
  });
});

describe('ReportPage: what this can\'t detect', () => {
  it('always shows the note, even without engine notes', async () => {
    const report = sampleReport();
    report.notes = [];
    renderReady(report);
    await reportReady();
    const note = screen.getByRole('complementary', { name: "What this can't detect" });
    expect(note).toHaveTextContent('AI use that nobody declared');
    for (const text of CANNOT_DETECT_TEXT) expect(note).toHaveTextContent(text);
    expect(within(note).getByRole('link', { name: 'How Byline works' })).toHaveAttribute('href', '/about');
  });

  it("shows the engine's own note first, then the fixed ones", async () => {
    renderReady();
    await reportReady();
    const items = within(screen.getByRole('complementary', { name: "What this can't detect" })).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Undeclared AI use leaves no trace in commits or pull requests');
    expect(items[1]).toHaveTextContent(CANNOT_DETECT_TEXT[1]!);
    expect(items[2]).toHaveTextContent(CANNOT_DETECT_TEXT[2]!);
  });

  it('stays visible, outside the tabs, whatever tab is open', async () => {
    renderReady();
    await reportReady();
    const note = screen.getByRole('complementary', { name: "What this can't detect" });
    expect(note.closest('[role="tabpanel"]')).toBeNull();
    for (const name of [/^Evidence/, /^Patterns/, /^Questions/, /^About this scan/]) {
      openTab(name);
      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('complementary', { name: "What this can't detect" })).toBe(note);
      expect(note).toBeVisible();
    }
  });
});

describe('ReportPage: evidence tab', () => {
  it('is the tab open at first', async () => {
    renderReady();
    await reportReady();
    expect(screen.getByRole('tab', { name: /^Evidence/ })).toHaveAttribute('aria-selected', 'true');
    expect(reportPanel('evidence')).toBeVisible();
    expect(reportPanel('evidence')).toContainElement(screen.getByRole('region', { name: /^Evidence/ }));
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (6)' })).toBeInTheDocument();
  });

  it('lists every evidence item with tier, tool, source, snippet, date and a GitHub link', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    const section = screen.getByRole('region', { name: /^Evidence/ });
    expect(section).toHaveTextContent('Every item links to its proof on GitHub.');
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(report.evidence.length);
    for (const [i, item] of items.entries()) {
      const e = report.evidence[i]!;
      expect(item).toHaveAttribute('id', `ev-${e.id}`);
      // Focusable from code (links elsewhere in the report go to an item), not with the Tab key.
      expect(item).toHaveAttribute('tabindex', '-1');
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

  it('says so when there is no evidence', async () => {
    const report = sampleReport();
    report.evidence = [];
    renderReady(report);
    await reportReady();
    const section = screen.getByRole('region', { name: /^Evidence/ });
    expect(section).toHaveTextContent('No declared AI use was found in the commits and pull requests checked.');
    expect(within(section).queryByRole('listitem')).toBeNull();
    expect(document.getElementById('squashtrace-help')).toBeNull();
  });

  it('labels and explains SquashTrace recoveries', async () => {
    renderReady();
    await reportReady();
    const item = document.getElementById('ev-p2-declaration')!;
    expect(within(item).getByText('SquashTrace')).toBeInTheDocument();
    expect(item).toHaveTextContent('Found only in pull request data');
    expect(document.getElementById('squashtrace-help')).toHaveTextContent('squash-merged');
    expect(reportPanel('evidence')).toContainElement(document.getElementById('squashtrace-help'));
    expect(document.getElementById('ev-c-a000003-co-author')).not.toHaveTextContent('Found only in pull request data');
  });

  it('shows repo config files as not counted, each with a link', async () => {
    const report = sampleReport();
    renderReady(report);
    await reportReady();
    const files = screen.getByRole('region', { name: 'AI tool config files (shown, not counted)' });
    expect(reportPanel('evidence')).toContainElement(files);
    expect(files).toHaveTextContent('CLAUDE.md');
    expect(files).toHaveTextContent('.github/copilot-instructions.md');
    expect(files).toHaveTextContent('never change a number');
    const links = within(files).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const l of links) expect(l.getAttribute('href')).toMatch(/^https:\/\/github\.com\/example-org\/widget\/blob\//);
    for (const e of report.repoEvidence) expect(files).toContainElement(document.getElementById(`ev-${e.id}`));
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
    const section = screen.getByRole('region', { name: /^Evidence/ });
    expect(screen.getByRole('heading', { level: 2, name: 'Evidence (60)' })).toBeInTheDocument();
    expect(within(section).getAllByRole('listitem')).toHaveLength(8);
    expect(document.getElementById('ev-e7')).not.toBeNull();
    expect(document.getElementById('ev-e8')).toBeNull();
    fireEvent.click(within(section).getByRole('button', { name: 'Show all 60 items' }));
    expect(within(section).getAllByRole('listitem')).toHaveLength(60);
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('has no "Show all" button when everything fits', async () => {
    const report = sampleReport();
    const base = report.evidence[0]!;
    report.evidence = Array.from({ length: 8 }, (_, i) => ({ ...base, id: `e${i}` }));
    renderReady(report);
    await reportReady();
    const section = screen.getByRole('region', { name: /^Evidence/ });
    expect(within(section).getAllByRole('listitem')).toHaveLength(8);
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull();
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

describe('ReportPage: share', () => {
  it('offers a share link and badge markdown', async () => {
    renderReady();
    await reportReady();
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
    await reportReady();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to this report' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://byline.example/example-org/widget'));
    expect(await screen.findByText('Copied.')).toBeInTheDocument();
  });

  it('tells the visitor to copy by hand when the clipboard is not available', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
    renderReady();
    await reportReady();
    fireEvent.click(screen.getByRole('button', { name: 'Copy readme badge (markdown)' }));
    expect(await screen.findByText('Press Ctrl+C (or Cmd+C) to copy.')).toBeInTheDocument();
  });

  it('says what the badge really shows: the commits number, or "view report"', async () => {
    renderReady();
    await reportReady();
    const share = screen.getByRole('region', { name: 'Share' });
    expect(share).toHaveTextContent('The badge shows the commits number, rounded down (for example "12% AI-declared")');
    expect(share).toHaveTextContent('or "view report" when the repo is too big to work out on the server');
    expect(share).toHaveTextContent('It always links to this report.');
    expect(share).not.toHaveTextContent('never shows a number');
  });

  it('stays outside the tabs', async () => {
    renderReady();
    await reportReady();
    const share = screen.getByRole('region', { name: 'Share' });
    expect(share.closest('[role="tabpanel"]')).toBeNull();
    openTab(/^Patterns/);
    expect(share).toBeVisible();
  });
});

describe('ReportPage: ready, whole page', () => {
  it('has no accessibility violations', async () => {
    const { container } = renderReady();
    await reportReady();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  it('never uses forbidden wording', async () => {
    renderReady();
    await reportReady();
    expect(document.body.textContent).not.toMatch(FORBIDDEN_WORDING);
  });
});
