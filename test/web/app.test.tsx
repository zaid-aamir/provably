/**
 * The site shell: skip link, top bar, the page inside <main>, footer, and moving between pages.
 * A report route asks for a scan; here that request never answers, so the page stays on its
 * scanning screen (report-states.test.tsx covers what comes after).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import axe from 'axe-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/web/app';
import { SOURCE_REPO_URL } from '../../src/web/site';

async function expectNoAxeViolations(container: Element) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

const HOME_HEADING = 'Was this repo built with AI?';

// The shell's own header and footer, by class: a page may hold a <header> or <footer> of its own.
const topBar = () => document.querySelector<HTMLElement>('header.topbar')!;
const footer = () => document.querySelector<HTMLElement>('footer.footer')!;
const topNav = () => within(topBar()).getByRole('navigation', { name: 'Main' });
const main = () => screen.getByRole('main');

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
});

describe('App shell', () => {
  it('renders the home page with no accessibility violations', async () => {
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: HOME_HEADING })).toBeInTheDocument();
    expect(document.title).toBe('Merovi — AI likelihood for any GitHub repo');
    await expectNoAxeViolations(container);
  });

  it('has a skip link to the page content', () => {
    render(<App />);
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    expect(skip).toHaveClass('skip-link');
    expect(main()).toHaveAttribute('id', 'main');
    expect(main()).toHaveAttribute('tabindex', '-1');
    // It is the first thing a keyboard reaches.
    expect(document.querySelector('a, button, input')).toBe(skip);
  });

  it('top bar: the logo, then How it works, About and GitHub', () => {
    render(<App />);
    const bar = topBar();
    expect(bar).not.toBeNull();
    // The logo comes first, then the links.
    const logo = within(bar).getByRole('link', { name: 'Merovi, home' });
    expect(logo).toHaveAttribute('href', '/');
    expect(logo.compareDocumentPosition(topNav()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const links = within(topNav()).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['How it works', '/#how-it-works'],
      ['About', '/about'],
      ['GitHub', SOURCE_REPO_URL],
    ]);
    expect(SOURCE_REPO_URL).toBe('https://github.com/zaid-aamir/merovi');
    expect(within(topNav()).getByRole('link', { name: 'GitHub' })).toHaveAttribute('rel', 'noopener noreferrer');
    for (const a of links) expect(a).toHaveClass('topnav__link');
  });

  it('footer: the one sentence, then Privacy and About', () => {
    render(<App />);
    expect(footer()).not.toBeNull();
    expect(within(footer()).getByText('Merovi tells you how likely a repo was built with AI, and shows the proof.')).toBeInTheDocument();
    const links = within(within(footer()).getByRole('navigation', { name: 'Footer' })).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Privacy', '/privacy'],
      ['About', '/about'],
    ]);
  });

  it('shows the "Check another repo" box only on report pages', () => {
    const home = render(<App />);
    expect(screen.queryByLabelText('Check another repo')).toBeNull();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    home.unmount();

    for (const path of ['/about', '/privacy', '/no-such-page']) {
      history.replaceState(null, '', path);
      const page = render(<App />);
      expect(screen.queryByLabelText('Check another repo')).toBeNull();
      page.unmount();
    }

    history.replaceState(null, '', '/example-org/widget');
    render(<App />);
    const box = screen.getByLabelText('Check another repo');
    expect(box.closest('header')).toBe(topBar());
    expect(within(topBar()).getByRole('button', { name: 'Check' })).toBeInTheDocument();
    // It sits between the logo and the links.
    expect(box.compareDocumentPosition(topNav()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('marks the link of the page you are on', async () => {
    history.replaceState(null, '', '/about');
    const about = render(<App />);
    expect(within(topNav()).getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
    expect(within(footer()).getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
    expect(within(footer()).getByRole('link', { name: 'Privacy' })).not.toHaveAttribute('aria-current');
    await waitFor(() => expect(document.title).toBe('About — Merovi'));
    about.unmount();

    history.replaceState(null, '', '/privacy');
    const privacy = render(<App />);
    expect(within(footer()).getByRole('link', { name: 'Privacy' })).toHaveAttribute('aria-current', 'page');
    expect(within(topNav()).getByRole('link', { name: 'About' })).not.toHaveAttribute('aria-current');
    privacy.unmount();

    history.replaceState(null, '', '/');
    render(<App />);
    expect(document.querySelector('[aria-current]')).toBeNull();
  });

  it('wraps the page in a keyed frame inside <main>', () => {
    render(<App />);
    expect(main().children).toHaveLength(1);
    expect(main().firstElementChild).toHaveClass('page');
    expect(within(main()).getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});

describe('App: moving between pages', () => {
  it('goes to the report page from the home form', async () => {
    render(<App />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: 'https://github.com/facebook/react' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(location.pathname).toBe('/facebook/react');
    expect(await screen.findByRole('heading', { level: 1, name: 'facebook/react' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('facebook/react: AI likelihood — Merovi'));
    // The top bar now offers another search.
    expect(screen.getByLabelText('Check another repo')).toBeInTheDocument();
  });

  it('keeps report pages out of search engines, and only them', async () => {
    history.replaceState(null, '', '/');
    const robots = () => document.head.querySelector('meta[name="robots"]');
    render(<App />);
    await waitFor(() => expect(document.title).toBe('Merovi — AI likelihood for any GitHub repo'));
    expect(robots()).toBeNull();
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: 'facebook/react' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    await waitFor(() => expect(robots()).toHaveAttribute('content', 'noindex'));
    fireEvent.click(within(topNav()).getByRole('link', { name: 'About' }));
    await waitFor(() => expect(document.title).toBe('About — Merovi'));
    expect(robots()).toBeNull();
  });

  it('shows an error for bad input and stays on the home page', async () => {
    render(<App />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: 'not a repo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a public GitHub repo');
    expect(location.pathname).toBe('/');
  });

  it('renders a report route directly, with no accessibility violations', async () => {
    history.replaceState(null, '', '/example-org/widget');
    const { container } = render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'example-org/widget' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });

  it('checks another repo from the top bar, and the box clears itself', async () => {
    history.replaceState(null, '', '/example-org/widget');
    render(<App />);
    const box = screen.getByLabelText('Check another repo');
    fireEvent.input(box, { target: { value: 'vitejs/vite' } });
    fireEvent.click(within(topBar()).getByRole('button', { name: 'Check' }));
    expect(location.pathname).toBe('/vitejs/vite');
    expect(await screen.findByRole('heading', { level: 1, name: 'vitejs/vite' })).toBeInTheDocument();
    expect(screen.getByLabelText('Check another repo')).toHaveValue('');
  });

  it('follows internal links without loading a new page, and moves focus to <main>', async () => {
    render(<App />);
    const mainBefore = main();
    const about = within(topNav()).getByRole('link', { name: 'About' });
    about.focus();
    // (The router handles the click itself, so jsdom is never asked to load "/about".)
    expect(fireEvent.click(about)).toBe(false);
    expect(location.pathname).toBe('/about');
    await waitFor(() => expect(document.title).toBe('About — Merovi'));
    expect(screen.queryByRole('heading', { level: 1, name: HOME_HEADING })).toBeNull();
    expect(within(main()).getByRole('heading', { level: 1 })).toBeInTheDocument();
    // The shell stayed; only the page inside it changed. Focus starts at the new page.
    expect(main()).toBe(mainBefore);
    expect(main()).toHaveFocus();
  });

  it('does not take the focus when the page first loads', () => {
    render(<App />);
    expect(document.body).toHaveFocus();
  });

  it('goes back to the home page from the logo', async () => {
    history.replaceState(null, '', '/privacy');
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: 'Merovi, home' }));
    expect(location.pathname).toBe('/');
    expect(await screen.findByRole('heading', { level: 1, name: HOME_HEADING })).toBeInTheDocument();
    expect(main()).toHaveFocus();
  });

  it('leaves links to other sites to the browser', () => {
    render(<App />);
    const before = location.href;
    const push = vi.spyOn(history, 'pushState');
    // Runs after the router's own listener, and stops jsdom from trying to load github.com.
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    fireEvent.click(within(topNav()).getByRole('link', { name: 'GitHub' }));
    expect(push).not.toHaveBeenCalled();
    expect(location.href).toBe(before);
    push.mockRestore();
  });

  it('shows "not found" for a path that is neither a page nor a repo', async () => {
    history.replaceState(null, '', '/no-such-page');
    render(<App />);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Not found — Merovi'));
  });
});
