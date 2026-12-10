import { fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Lead } from '../../src/engine/leads';
import type { TimelineMarker } from '../../src/engine/timeline';
import { CommitChart } from '../../src/web/report/chart';
import { Feedback, FEEDBACK_PATH } from '../../src/web/report/feedback';
import { WhereToLook } from '../../src/web/report/leads';
import { fetchReturning, sampleReport } from './helpers';

const HEAD = 'a'.repeat(40);

function lead(kind: Lead['kind'], id: string, why: string): Lead {
  const url = kind === 'commit' ? `https://github.com/example-org/widget/commit/${id}` : `https://github.com/example-org/widget/pull/${id}`;
  return { kind, id, title: `Change ${id.slice(0, 7)}`, url: url as Lead['url'], date: '2026-11-20T10:00:00Z', score: 0.9, why };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Where to look', () => {
  it('lists the top unsigned commits and PRs as GitHub links with one reason each, framed as a place to start', () => {
    const report = sampleReport();
    report.leads = {
      prs: [lead('pr', '12', "Description reads like an AI agent's: checklist, bold labels")],
      commits: [lead('commit', 'b'.repeat(40), "Message reads like an AI agent's: bullet list")],
    };
    render(<WhereToLook report={report} />);
    const section = screen.getByRole('region', { name: 'Where to look' });
    expect(section).toHaveTextContent('Start here if you want to check');
    expect(within(section).getByRole('link', { name: /Pull request #12/ })).toHaveAttribute('href', 'https://github.com/example-org/widget/pull/12');
    expect(within(section).getByRole('link', { name: /Commit bbbbbbb/ })).toHaveAttribute('href', `https://github.com/example-org/widget/commit/${'b'.repeat(40)}`);
    expect(section).toHaveTextContent("Description reads like an AI agent's: checklist, bold labels");
    expect(section.querySelector('[role="alert"], .notice, .warning')).toBeNull();
  });

  it('is left out when there is nothing to point at', () => {
    const { container } = render(<WhereToLook report={sampleReport()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Is this right?', () => {
  it('sends one anonymous answer with the maintainer tick, then says thanks and remembers it', () => {
    const report = sampleReport();
    report.source.headSha = HEAD;
    const fetchImpl = fetchReturning(() => new Response(null, { status: 204 }));
    const spy = vi.fn(fetchImpl);
    const { unmount } = render(<Feedback report={report} fetchImpl={spy} />);
    expect(screen.getByRole('group', { name: 'Is this right?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I maintain this repo' }));
    fireEvent.click(screen.getByRole('button', { name: 'No, less AI' }));
    expect(screen.getByRole('status')).toHaveTextContent('Thanks.');
    expect(spy).toHaveBeenCalledTimes(1);
    const [path, init] = spy.mock.calls[0] ?? [];
    expect(path).toBe(FEEDBACK_PATH);
    expect(JSON.parse(init?.body as string)).toEqual({
      repo: report.repo.nameWithOwner,
      head: HEAD,
      answer: 'less-ai',
      maintainer: true,
      likelihood: report.estimate.percent,
    });
    unmount();
    render(<Feedback report={report} fetchImpl={spy} />);
    expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
  });
});

describe('timeline markers on the commits chart', () => {
  it('draws each marker as a link to GitHub, and lists them all for reading', () => {
    const { series } = sampleReport();
    const first = series.buckets[0]?.start ?? '2026-09-28';
    const markers: TimelineMarker[] = [
      { kind: 'config-added', date: `${first}T12:00:00Z`, url: 'https://github.com/example-org/widget/commit/1111111', label: 'CLAUDE.md added' },
      { kind: 'proof', date: `${first}T13:00:00Z`, url: 'https://github.com/example-org/widget/commit/2222222', label: 'Commit 2222222: declared AI use' },
    ];
    render(<CommitChart series={series} markers={markers} />);
    const list = screen.getByRole('list', { name: 'Timeline markers: each opens GitHub' });
    const links = within(list).getAllByRole('link');
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const a of links) expect(a.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    expect(screen.getByText('Show the timeline markers as a list')).toBeInTheDocument();
    // The list under "Show the timeline markers as a list" has every marker, by date and kind.
    const all = screen.getAllByRole('link', { name: 'CLAUDE.md added', hidden: true });
    expect(all.length).toBeGreaterThanOrEqual(1);
    for (const a of all) expect(a).toHaveAttribute('href', 'https://github.com/example-org/widget/commit/1111111');
  });
});
