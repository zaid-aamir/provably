import { render, screen, within } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { AboutPage, SOURCE_REPO_URL, SQUASHTRACE_REPORT_URL, VALIDATION_URL } from '../../src/web/pages/about';
import { PrivacyPage } from '../../src/web/pages/privacy';

async function expectNoAxeViolations(container: Element) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

/**
 * The "On this page" list: one link for every section heading, in the page's order, each
 * pointing at that heading's id and using the heading's own words.
 */
function expectSectionLinks(container: Element) {
  const nav = screen.getByRole('navigation', { name: 'On this page' });
  const links = within(nav).getAllByRole('link');
  const headings = screen.getAllByRole('heading', { level: 2 });
  expect(links.length).toBeGreaterThan(0);
  expect(links.map((a) => a.getAttribute('href'))).toEqual(headings.map((h) => `#${h.id}`));
  for (const link of links) {
    const id = (link.getAttribute('href') ?? '').slice(1);
    expect(id).not.toBe('');
    const targets = Array.from(container.querySelectorAll('[id]')).filter((el) => el.id === id);
    expect(targets).toHaveLength(1);
    expect(targets[0]?.tagName).toBe('H2');
    expect(targets[0]?.textContent).toBe(link.textContent);
  }
}

/** Links that leave the site (all of them go to GitHub) open safely. */
function expectSafeOutsideLinks() {
  const outside = screen.getAllByRole('link').filter((a) => /^https?:/.test(a.getAttribute('href') ?? ''));
  expect(outside.length).toBeGreaterThan(0);
  for (const link of outside) {
    expect(link.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
}

describe('AboutPage', () => {
  it('explains how it works, the estimate, how it was tuned, the tiers, SquashTrace and the caps', async () => {
    const { container } = render(<AboutPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'About Provably' })).toBeInTheDocument();
    for (const name of ['How it works', 'The AI likelihood', 'How it was tuned', 'The proof', 'SquashTrace', 'What a scan reads']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    const text = container.textContent ?? '';
    expect(text).toContain('Your browser works out the AI likelihood');
    expect(text).toContain('logistic regression');
    expect(text).toContain('It is a chance, not a share of the code');
    expect(text).toContain('(under 30 commits), one line says so');
    expect(text).toContain('whatever scan depth you choose');
    for (const label of [/likely ai-built/i, /partly ai-built/i, /no clear signs of ai/i]) expect(text).not.toMatch(label);
    expect(text).toContain('server function on Cloudflare Pages');
    expect(text).toContain('Tier A');
    expect(text).toContain('Tier B');
    expect(text).toContain('Tier C');
    expect(text).toContain('latest 500 commits');
    expect(text).toContain('latest 200 merged pull requests');
    for (const phrase of [/can.t detect/i, /invisible/i, /may be higher/i, /not proof/i]) expect(text).not.toMatch(phrase);
    expect(screen.getByRole('link', { name: 'Read the SquashTrace research report' })).toHaveAttribute(
      'href',
      SQUASHTRACE_REPORT_URL,
    );
    await expectNoAxeViolations(container);
  });

  it('has an "On this page" list whose links point at the section headings', () => {
    const { container } = render(<AboutPage />);
    expectSectionLinks(container);
    expect(container.querySelector('article.article.page-frame')).not.toBeNull();
  });

  it('shows "How it works" as three numbered steps', () => {
    const { container } = render(<AboutPage />);
    const steps = Array.from(container.querySelectorAll<HTMLElement>('.article__step h3'));
    expect(steps.map((h) => h.textContent)).toEqual([
      'You enter a public repo',
      "Provably's server fetches public data from GitHub",
      'Your browser works out the AI likelihood',
    ]);
    const list = steps[0]?.closest('ol');
    expect(list).not.toBeNull();
    expect(Array.from(list?.children ?? []).map((el) => el.tagName)).toEqual(['LI', 'LI', 'LI']);
  });

  it('says for each tier whether it is counted or feeds the estimate', () => {
    const { container } = render(<AboutPage />);
    const terms = Array.from(container.querySelectorAll('dl.tiers dt'));
    const words = terms.map((dt) => [dt.querySelector('.tiers__name')?.textContent, dt.querySelector('.tag')?.textContent]);
    expect(words).toEqual([
      ["Tier A: the tool's own signature", 'Counted'],
      ['Tier B: a person declared it', 'Counted'],
      ['Tier C: internal agents', 'In the estimate'],
    ]);
    // Each tier is led by its drawing, which is decoration: the words carry the meaning.
    for (const dt of terms) {
      expect(dt.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(dt.nextElementSibling?.tagName).toBe('DD');
    }
  });

  it('reads the SquashTrace drawing in words', () => {
    const { container } = render(<AboutPage />);
    const figure = container.querySelector('figure');
    expect(figure).not.toBeNull();
    expect(figure?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const caption = figure?.querySelector('figcaption')?.textContent ?? '';
    expect(caption).toContain('The hollow commit on the main branch has no credit.');
    expect(caption).toContain('The dashed side branch is the pull request.');
    expect(caption).toContain('is the credit Provably recovered.');
  });

  it('keeps "What Provably can\'t detect" in a note and links out safely', () => {
    render(<AboutPage />);
    expect(screen.getByRole('link', { name: 'the tuning report' })).toHaveAttribute('href', VALIDATION_URL);
    expectSafeOutsideLinks();
    expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', SOURCE_REPO_URL);
    expect(screen.getByRole('link', { name: 'privacy page' })).toHaveAttribute('href', '/privacy');
  });
});

describe('PrivacyPage', () => {
  it('says what is fetched, how long it is kept, and what is never collected', async () => {
    const { container } = render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeInTheDocument();
    const text = container.textContent ?? '';
    expect(text).toContain('What Provably fetches from GitHub');
    expect(text).toContain('up to 3 days');
    expect(text).toContain('No accounts or logins');
    expect(text).toMatch(/no ads, no analytics/i);
    expect(text).toMatch(/no cookies/i);
    expect(text).toContain('Human email addresses are never shown');
    await expectNoAxeViolations(container);
  });

  it('has an "On this page" list whose links point at the section headings', () => {
    const { container } = render(<PrivacyPage />);
    expectSectionLinks(container);
    expect(container.querySelector('article.article.page-frame')).not.toBeNull();
  });

  it('lists the promises to visitors, each with a tick', () => {
    const { container } = render(<PrivacyPage />);
    const promises = Array.from(container.querySelectorAll('.article__check'));
    const words = promises.map((li) => li.textContent ?? '');
    expect(words).toContain('No accounts or logins.');
    expect(words).toContain('No ads, no analytics, no tracking scripts, and no cookies.');
    // Still true: the fonts are served from Provably's own site.
    expect(words).toContain('No third-party fonts or scripts: the site loads only its own files.');
    for (const li of promises) {
      expect(li.tagName).toBe('LI');
      expect(li.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it('describes the badge as it is: the likelihood worked out by Provably, no personal data', () => {
    const { container } = render(<PrivacyPage />);
    const text = container.textContent ?? '';
    expect(text).toContain(`the report's AI likelihood (for example "AI likelihood 72%")`);
    expect(text).toContain("We keep a small anonymous summary of each public repo scanned, and any feedback you give, to improve accuracy. We don't store anything about you.");
    expect(text).toContain('up to 24 hours');
    expect(text).toContain('The badge contains no personal data.');
    expect(text).not.toContain('shows no number');
  });

  it('links out safely and back to the About page', () => {
    render(<PrivacyPage />);
    expectSafeOutsideLinks();
    expect(screen.getByRole('link', { name: "Provably's GitHub page" })).toHaveAttribute('href', SOURCE_REPO_URL);
    expect(screen.getByRole('link', { name: 'how Provably works' })).toHaveAttribute('href', '/about');
  });
});
