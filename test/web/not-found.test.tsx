/**
 * The page for an address that is neither a page nor /owner/name: the same friendly card as a
 * report error, with a way on (the search, or one of the example repos).
 */
import { render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { NotFoundPage } from '../../src/web/pages/not-found';
import { EXAMPLE_REPOS } from '../../src/web/site';
import { FORBIDDEN_WORDING } from './helpers';

describe('NotFoundPage', () => {
  it('has one page heading and one plain sentence', () => {
    render(<NotFoundPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(document.querySelector('.state__text')).toHaveTextContent(
      'That address is not a page or a GitHub repo. A report address looks like /owner/name.',
    );
    expect(document.body.textContent).not.toMatch(FORBIDDEN_WORDING);
  });

  it('sits in the page frame, in the same card as a report error, without being an alert', () => {
    const { container } = render(<NotFoundPage />);
    const root = container.firstElementChild!;
    expect(root).toHaveClass('notfound', 'page-frame');
    expect(root.querySelector('.state')).not.toBeNull();
    // Nothing went wrong while the visitor waited: no alert, no status, no error code.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(root.querySelector('[data-code]')).toBeNull();
  });

  it('offers "Try another repo" as the main action, back to the search', () => {
    render(<NotFoundPage />);
    const link = screen.getByRole('link', { name: 'Try another repo' });
    expect(link).toHaveAttribute('href', '/');
    expect(link).toHaveClass('btn');
    expect(link).not.toHaveClass('btn--quiet');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers the example repos, and says that Provably reads public repos only', () => {
    render(<NotFoundPage />);
    expect(screen.getByText('Or try one of these')).toBeInTheDocument();
    expect(EXAMPLE_REPOS.length).toBeGreaterThan(0);
    for (const repo of EXAMPLE_REPOS) {
      const chip = screen.getByRole('link', { name: repo });
      expect(chip).toHaveAttribute('href', `/${repo}`);
      expect(chip).toHaveClass('chip');
    }
    // The main action and the chips are the only links.
    expect(screen.getAllByRole('link')).toHaveLength(EXAMPLE_REPOS.length + 1);
    expect(screen.getByText('Provably reads public repos only. It never asks you to log in.')).toBeInTheDocument();
  });

  it('draws the branch line running out into an empty commit, as decoration', () => {
    render(<NotFoundPage />);
    const art = document.querySelector('.state__art')!;
    expect(art).toHaveAttribute('aria-hidden', 'true');
    expect(art.querySelector('svg.rail-node--empty')).not.toBeNull();
    expect(art.textContent).toBe('');
  });

  it('uses no inline style strings (the Content-Security-Policy forbids them)', () => {
    const { container } = render(<NotFoundPage />);
    expect(container.querySelector('style')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<NotFoundPage />);
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
