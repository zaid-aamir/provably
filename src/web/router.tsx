/**
 * Tiny client-side router (no dependency). Routes:
 *   /                 home
 *   /about            about
 *   /privacy          privacy
 *   /:owner/:repo     report (also /-/:owner/:repo for reserved owners; see engine/repo.ts)
 * Anything else renders "not found". Cloudflare serves index.html for every unknown path
 * (SPA fallback), so this decides what to show.
 *
 * A page change (the path changes) also does three things:
 *   - Scroll: to the element named by the hash once the new page is drawn (/#how-it-works),
 *     otherwise to the top.
 *   - Focus: moves to <main id="main">, so keyboard and screen-reader users start at the new page.
 *   - Motion: where the browser has view transitions and the visitor allows motion, the change
 *     runs inside one, so the old page fades out while the top bar stays put (styles/motion.css).
 * Links to a place on the page you are on (#main, a report's tabs, #ev-...) are left to the
 * browser and to the page itself. Arriving at an address with a hash (/#how-it-works opened in
 * a new tab) scrolls to that element once the page is drawn, and changes nothing else.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { parseReportPath, type RepoRef } from '../engine/repo';
import { canAnimate } from './ui/motion';

export type Route =
  | { page: 'home' }
  | { page: 'about' }
  | { page: 'privacy' }
  | { page: 'report'; repo: RepoRef }
  | { page: 'not-found' };

export function matchRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { page: 'home' };
  if (path === '/about') return { page: 'about' };
  if (path === '/privacy') return { page: 'privacy' };
  const repo = parseReportPath(path);
  return repo ? { page: 'report', repo } : { page: 'not-found' };
}

const NAVIGATE_EVENT = 'provably:navigate';

/** The scroll offset the old page had, for its fade-out (read by styles/motion.css). */
const SCROLL_PROPERTY = '--vt-scroll';

/** If the new page has not been drawn by then, a view transition stops waiting for it. */
const RENDER_WAIT_MS = 400;

/** How many usePathname() hooks are mounted: with none, nothing will draw a new page. */
let listeners = 0;

/** Things waiting for the new page to be in the document. */
let waiting: Array<() => void> = [];

/** Counts page changes that run as view transitions, so each can tell if it is the latest. */
let pageChanges = 0;

/** The new page is in the document (called from usePathname's layout effect). */
function pageCommitted(): void {
  const run = waiting;
  waiting = [];
  for (const fn of run) fn();
}

/** Scroll to the element the address's hash names. False if there is none (or no way to scroll). */
function scrollToHash(): boolean {
  const raw = location.hash.slice(1);
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // Not valid percent-encoding: look for it as written.
  }
  const target = id ? document.getElementById(id) : null;
  // (jsdom has no scrollIntoView.)
  if (!target || typeof target.scrollIntoView !== 'function') return false;
  target.scrollIntoView();
  return true;
}

/** After a page change: go to the element the hash names, or to the top. */
function settleScroll(): void {
  if (!scrollToHash()) window.scrollTo(0, 0);
}

/** Put focus on the page's <main>, without scrolling to it. It is a place, not a control. */
function focusMain(): void {
  document.getElementById('main')?.focus({ preventScroll: true });
}

/** Go to an internal path without a full page load. */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const fromPath = location.pathname;
  if (opts.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  const announce = () => window.dispatchEvent(new Event(NAVIGATE_EVENT));

  // The same page (only the hash or the query changed), or nothing mounted that would draw a
  // new one: there is no render to wait for.
  if (location.pathname === fromPath || listeners === 0) {
    announce();
    settleScroll();
    return;
  }

  if (typeof document.startViewTransition !== 'function' || !canAnimate()) {
    waiting.push(settleScroll);
    announce();
    return;
  }

  // The old page is photographed, then the callback draws the new one. --vt-scroll tells the
  // stylesheet how far the page has moved since, so the old picture fades out where it stood.
  const root = document.documentElement;
  const scrolledFrom = window.scrollY;
  const change = ++pageChanges;
  root.style.setProperty(SCROLL_PROPERTY, `${scrolledFrom}px`);
  const transition = document.startViewTransition(async () => {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
      setTimeout(resolve, RENDER_WAIT_MS);
      announce();
    });
    settleScroll();
    root.style.setProperty(SCROLL_PROPERTY, `${scrolledFrom - window.scrollY}px`);
  });
  const ignore = () => {};
  const tidy = () => {
    // Unless a newer page change is using it now.
    if (change === pageChanges) root.style.removeProperty(SCROLL_PROPERTY);
  };
  // A newer page change may skip this one: that is not an error.
  transition.ready.catch(ignore);
  transition.updateCallbackDone.catch(ignore);
  transition.finished.then(tidy, tidy);
}

/** Current path, re-rendering on back/forward and navigate(). */
export function usePathname(): string {
  const [pathname, setPathname] = useState(() => location.pathname);
  const firstRender = useRef(true);

  // A layout effect, so the listeners are there as soon as the page is: navigate() counts on it.
  useLayoutEffect(() => {
    const update = () => setPathname(location.pathname);
    const onHistory = () => {
      // Back and Forward: the browser puts the scroll back itself, so nothing may move it.
      waiting = [];
      update();
    };
    window.addEventListener('popstate', onHistory);
    window.addEventListener(NAVIGATE_EVENT, update);
    listeners++;
    return () => {
      listeners--;
      window.removeEventListener('popstate', onHistory);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);

  // The page for a path has just been drawn: on arrival, or after navigate(), Back or Forward.
  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      // Arriving at /#how-it-works: the browser looked for the section before the page was drawn.
      scrollToHash();
    } else {
      focusMain();
    }
    pageCommitted();
  }, [pathname]);

  return pathname;
}

/**
 * Intercept clicks on same-origin <a href="/..."> links so they navigate client-side.
 * Plain <a> elements keep working without JS-specific components.
 */
export function useLinkInterception(): void {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
      // /api/* and /badge/* are served by the Worker, not the app.
      if (/^\/(api|badge)(\/|$)/.test(a.pathname)) return;
      // In-page anchors (#main, #ev-...) keep the browser's own scroll and focus behaviour.
      if (a.hash && a.pathname === location.pathname && a.search === location.search) return;
      e.preventDefault();
      navigate(a.pathname + a.search + a.hash);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}
