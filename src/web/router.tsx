/**
 * Tiny client-side router (no dependency). Routes:
 *   /                 home
 *   /about            about
 *   /privacy          privacy
 *   /:owner/:repo     report (also /-/:owner/:repo for reserved owners; see engine/repo.ts)
 * Anything else renders "not found". Cloudflare serves index.html for every unknown path
 * (SPA fallback), so this decides what to show.
 */
import { useEffect, useState } from 'preact/hooks';
import { parseReportPath, type RepoRef } from '../engine/repo';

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

const NAVIGATE_EVENT = 'byline:navigate';

/** Go to an internal path without a full page load. */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  window.scrollTo(0, 0);
}

/** Current path, re-rendering on back/forward and navigate(). */
export function usePathname(): string {
  const [pathname, setPathname] = useState(() => location.pathname);
  useEffect(() => {
    const update = () => setPathname(location.pathname);
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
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
