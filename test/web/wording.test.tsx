/**
 * CLAUDE.md wording rules: the UI must never say "AI-generated" or "human-written".
 * Renders every page and every report state and checks all visible text and attributes.
 */
import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import type { Report } from '../../src/engine/types';
import { App } from '../../src/web/app';
import { AboutPage } from '../../src/web/pages/about';
import { HomePage } from '../../src/web/pages/home';
import { NotFoundPage } from '../../src/web/pages/not-found';
import { PrivacyPage } from '../../src/web/pages/privacy';
import { ReportPage } from '../../src/web/pages/report';
import { ALL_API_ERROR_CODES, friendlyError } from '../../src/web/report/errors';
import { FORBIDDEN_WORDING, fetchReturning, jsonResponse, sampleReport, sampleScan } from './helpers';

/** Visible text plus attributes people or screen readers see (titles, labels, alt, placeholders). */
function allText(): string {
  const attrs = Array.from(document.querySelectorAll('*')).flatMap((el) =>
    ['title', 'aria-label', 'alt', 'placeholder', 'value'].map((a) => el.getAttribute(a) ?? ''),
  );
  return `${document.body.textContent ?? ''}\n${attrs.join('\n')}`;
}

describe('forbidden wording', () => {
  it('the checker itself catches the phrases', () => {
    for (const bad of ['80% AI-generated', 'AI generated code', '20% human-written', 'Human written']) {
      expect(bad).toMatch(FORBIDDEN_WORDING);
    }
    expect('at least 40% declared AI use').not.toMatch(FORBIDDEN_WORDING);
  });

  it.each([
    ['home', () => <HomePage />],
    ['about', () => <AboutPage />],
    ['privacy', () => <PrivacyPage />],
    ['not found', () => <NotFoundPage />],
    ['app shell', () => <App />],
  ])('%s page', (_name, make) => {
    render(make());
    expect(allText()).not.toMatch(FORBIDDEN_WORDING);
  });

  it('report: ready, including zero and partial-data variants', async () => {
    const variants: Report[] = [sampleReport()];
    const zero = sampleReport();
    zero.headline.commits = { ...zero.headline.commits, declared: 0, percentFloor: 0 };
    zero.evidence = [];
    zero.source.limits.warnings = ['prs_unavailable', 'pr_commits_partial', 'root_commit_unavailable', 'files_unavailable', 'commits_partial', 'stats_unavailable', 'size_capped', 'total_unknown'];
    zero.series.prCoverage = { kind: 'none' };
    variants.push(zero);
    for (const report of variants) {
      const fetchImpl = fetchReturning(() => jsonResponse(sampleScan()));
      const { unmount } = render(<ReportPage repo={{ owner: 'a', name: 'b' }} fetchImpl={fetchImpl} analyze={() => report} />);
      await screen.findByRole('heading', { level: 2, name: 'Declared AI use' });
      expect(allText()).not.toMatch(FORBIDDEN_WORDING);
      unmount();
    }
  });

  it('report: loading', () => {
    render(<ReportPage repo={{ owner: 'a', name: 'b' }} fetchImpl={fetchReturning(() => new Promise(() => {}))} />);
    expect(allText()).not.toMatch(FORBIDDEN_WORDING);
  });

  it('every error message', () => {
    for (const code of [...ALL_API_ERROR_CODES, 'network', 'bad_response', 'analysis_failed']) {
      const f = friendlyError(code, 'a/b', { retryAfterSeconds: 60 });
      expect(`${f.title} ${f.message}`).not.toMatch(FORBIDDEN_WORDING);
    }
  });
});
