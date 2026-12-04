import { render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { AboutPage, SQUASHTRACE_REPORT_URL } from '../../src/web/pages/about';
import { PrivacyPage } from '../../src/web/pages/privacy';

async function expectNoAxeViolations(container: Element) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe('AboutPage', () => {
  it('explains how it works, the tiers, SquashTrace, the caps and what it cannot detect', async () => {
    const { container } = render(<AboutPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'About Byline' })).toBeInTheDocument();
    for (const name of ['How it works', "What counts, and what doesn't", 'SquashTrace', 'Limits', "What Byline can't detect"]) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    const text = container.textContent ?? '';
    expect(text).toContain('Your browser does the detection');
    expect(text).toContain('Cloudflare Worker');
    expect(text).toContain('Tier A');
    expect(text).toContain('Tier B');
    expect(text).toContain('Tier C');
    expect(text).toContain('latest 500 commits');
    expect(text).toContain('latest 200 merged pull requests');
    expect(text).toContain('Undeclared AI use');
    expect(screen.getByRole('link', { name: 'Read the SquashTrace research report' })).toHaveAttribute(
      'href',
      SQUASHTRACE_REPORT_URL,
    );
    await expectNoAxeViolations(container);
  });
});

describe('PrivacyPage', () => {
  it('says what is fetched, how long it is kept, and what is never collected', async () => {
    const { container } = render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeInTheDocument();
    const text = container.textContent ?? '';
    expect(text).toContain('What Byline fetches from GitHub');
    expect(text).toContain('up to 3 days');
    expect(text).toContain('No accounts or logins');
    expect(text).toMatch(/no ads, no analytics/i);
    expect(text).toMatch(/no cookies/i);
    expect(text).toContain('Human email addresses are never shown');
    await expectNoAxeViolations(container);
  });
});
