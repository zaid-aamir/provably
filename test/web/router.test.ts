import { render, screen } from '@testing-library/preact';
import { h } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { matchRoute, navigate, usePathname } from '../../src/web/router';

describe('matchRoute', () => {
  it.each([
    ['/', { page: 'home' }],
    ['/about', { page: 'about' }],
    ['/about/', { page: 'about' }],
    ['/privacy', { page: 'privacy' }],
    ['/facebook/react', { page: 'report', repo: { owner: 'facebook', name: 'react' } }],
    ['/-/api/thing', { page: 'report', repo: { owner: 'api', name: 'thing' } }],
    ['/nope', { page: 'not-found' }],
    ['/api/scan', { page: 'not-found' }],
  ])('%s', (path, expected) => {
    expect(matchRoute(path)).toEqual(expected);
  });
});

/**
 * A stand-in for the app shell: <main id="main"> around a "page" that depends on the path.
 * The section #how-it-works exists only on "/", like on the real home page.
 */
function Shell() {
  const pathname = usePathname();
  return h(
    'main',
    { id: 'main', tabIndex: -1 },
    h('h1', null, `page ${pathname}`),
    pathname === '/' ? h('h2', { id: 'how-it-works' }, 'How it works') : h('a', { href: '/' }, 'Home'),
  );
}

describe('navigate', () => {
  /** The elements scrollIntoView() was called on (jsdom has no scrollIntoView of its own). */
  let scrolledTo: Element[];
  let scrollTo: MockInstance<typeof window.scrollTo>;
  const removeScrollIntoView = () => delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;

  beforeEach(() => {
    scrolledTo = [];
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value(this: Element) {
        scrolledTo.push(this);
      },
    });
    scrollTo = vi.spyOn(window, 'scrollTo');
  });

  afterEach(() => {
    removeScrollIntoView();
    scrollTo.mockRestore();
  });

  it('changes the address at once and draws the new page', async () => {
    history.replaceState(null, '', '/about');
    render(h(Shell, null));
    const entries = history.length;
    navigate('/privacy');
    expect(location.pathname).toBe('/privacy');
    expect(history.length).toBe(entries + 1);
    expect(await screen.findByRole('heading', { level: 1, name: 'page /privacy' })).toBeInTheDocument();
  });

  it('can replace the current history entry', () => {
    history.replaceState(null, '', '/about');
    const entries = history.length;
    navigate('/privacy', { replace: true });
    expect(location.pathname).toBe('/privacy');
    expect(history.length).toBe(entries);
  });

  it('goes to the top of a new page', async () => {
    history.replaceState(null, '', '/about');
    render(h(Shell, null));
    navigate('/');
    await screen.findByRole('heading', { level: 1, name: 'page /' });
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(scrolledTo).toEqual([]);
  });

  it('goes to the element named by the hash, once the new page has drawn it', async () => {
    history.replaceState(null, '', '/about');
    render(h(Shell, null));
    expect(document.getElementById('how-it-works')).toBeNull();

    navigate('/#how-it-works');
    expect(location.pathname).toBe('/');
    expect(location.hash).toBe('#how-it-works');
    const section = await screen.findByRole('heading', { level: 2, name: 'How it works' });
    expect(scrolledTo).toEqual([section]);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('on arrival, goes to the section the address names (the browser looked before the page was drawn)', () => {
    history.replaceState(null, '', '/#how-it-works');
    render(h(Shell, null));
    expect(scrolledTo).toEqual([screen.getByRole('heading', { level: 2, name: 'How it works' })]);
    expect(scrollTo).not.toHaveBeenCalled();
    // Arriving is not a page change: focus stays where the browser put it.
    expect(screen.getByRole('main')).not.toHaveFocus();
  });

  it('on arrival with no hash, or a hash that names nothing, leaves the scroll alone', () => {
    history.replaceState(null, '', '/about#patterns');
    render(h(Shell, null));
    expect(scrolledTo).toEqual([]);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('goes to the top when the new page has nothing with that name', async () => {
    render(h(Shell, null));
    navigate('/about#no-such-section');
    await screen.findByRole('heading', { level: 1, name: 'page /about' });
    expect(scrolledTo).toEqual([]);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('moves focus to <main> after a page change, but not on the first load', async () => {
    history.replaceState(null, '', '/about');
    render(h(Shell, null));
    const main = screen.getByRole('main');
    expect(main).not.toHaveFocus();
    const link = screen.getByRole('link', { name: 'Home' });
    link.focus();
    expect(link).toHaveFocus();

    navigate('/#how-it-works');
    await screen.findByRole('heading', { level: 2, name: 'How it works' });
    expect(main).toHaveFocus();
  });

  it('follows Back: the old page returns and focus moves to it', async () => {
    history.replaceState(null, '', '/about');
    render(h(Shell, null));
    navigate('/');
    await screen.findByRole('heading', { level: 1, name: 'page /' });
    scrollTo.mockClear();

    // What the browser does for Back: the address changes, then "popstate".
    history.replaceState(null, '', '/about');
    screen.getByRole('main').blur();
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(await screen.findByRole('heading', { level: 1, name: 'page /about' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
    // The browser puts the scroll back itself.
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrolledTo).toEqual([]);
  });

  it('with no page mounted, still changes the address and settles the scroll', () => {
    const section = document.createElement('div');
    section.id = 'how-it-works';
    document.body.append(section);
    try {
      navigate('/#how-it-works');
      expect(location.hash).toBe('#how-it-works');
      expect(scrolledTo).toEqual([section]);
      navigate('/facebook/react');
      expect(location.pathname).toBe('/facebook/react');
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    } finally {
      section.remove();
    }
  });

  it('does not throw where there is no scrollIntoView (jsdom)', () => {
    removeScrollIntoView();
    const section = document.createElement('div');
    section.id = 'how-it-works';
    document.body.append(section);
    try {
      expect(() => navigate('/#how-it-works')).not.toThrow();
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    } finally {
      section.remove();
    }
  });
});
