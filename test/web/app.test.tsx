import { fireEvent, render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/web/app';

async function expectNoAxeViolations(container: Element) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe('App', () => {
  it('renders the home page with no accessibility violations', async () => {
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Byline' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });

  it('navigates to the report route from the form', async () => {
    render(<App />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: 'https://github.com/facebook/react' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(location.pathname).toBe('/facebook/react');
    expect(await screen.findByRole('heading', { level: 1, name: 'facebook/react' })).toBeInTheDocument();
  });

  it('shows an error for bad input', async () => {
    render(<App />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: 'not a repo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a public GitHub repo');
  });

  it('renders a report route directly', async () => {
    history.replaceState(null, '', '/example-org/widget');
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });

  it('client-side navigates on internal link clicks', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: 'About' }));
    expect(location.pathname).toBe('/about');
    expect(await screen.findByRole('heading', { level: 1, name: 'About Byline' })).toBeInTheDocument();
  });
});
