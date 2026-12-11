/**
 * The site shell: skip link, top bar, the current page inside <main>, footer.
 * Styles: styles/shell.css. Page changes (scroll, focus, the fade) are in router.tsx.
 */
import { useEffect } from 'preact/hooks';
import { formatRepo, repoKey } from '../engine/repo';
import { AboutPage } from './pages/about';
import { HomePage } from './pages/home';
import { NotFoundPage } from './pages/not-found';
import { PrivacyPage } from './pages/privacy';
import { ReportPage } from './pages/report';
import { matchRoute, useLinkInterception, usePathname, type Route } from './router';
import { SITE_URL, SOURCE_REPO_URL } from './site';
import { Logo } from './ui/logo';
import { RepoSearch } from './ui/repo-search';

function titleFor(route: Route): string {
  switch (route.page) {
    case 'home':
      return 'Merovi — AI likelihood for any GitHub repo';
    case 'about':
      return 'About — Merovi';
    case 'privacy':
      return 'Privacy — Merovi';
    case 'report':
      return `${formatRepo(route.repo)}: AI likelihood — Merovi`;
    case 'not-found':
      return 'Not found — Merovi';
  }
}

/** The pages search engines may list, with their one address each (src/web/public/sitemap.xml). */
const INDEXABLE: Partial<Record<Route['page'], string>> = { home: '/', about: '/about', privacy: '/privacy' };

/**
 * Search engines: home, about and privacy point at their own address. Report pages are about other
 * people's repos, so they (and not-found pages) carry <meta name="robots" content="noindex">.
 */
function updateSearchTags(route: Route, pathname: string): void {
  const path = INDEXABLE[route.page];
  let robots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (path !== undefined) {
    robots?.remove();
  } else {
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.append(robots);
    }
    robots.content = 'noindex';
  }
  const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (canonical) canonical.href = `${SITE_URL}${path ?? pathname}`;
}

/** One key per page: when it changes, the page is drawn afresh and plays its entrance. */
function pageKey(route: Route): string {
  return route.page === 'report' ? `report:${repoKey(route.repo)}` : route.page;
}

/** aria-current for a link to `page`: the stylesheet keeps the underline under the current one. */
const current = (route: Route, page: Route['page']): 'page' | undefined => (route.page === page ? 'page' : undefined);

export function App() {
  const pathname = usePathname();
  useLinkInterception();
  const route = matchRoute(pathname);

  useEffect(() => {
    document.title = titleFor(route);
    updateSearchTags(route, pathname);
  });

  return (
    <>
      <a class="skip-link" href="#main">
        Skip to content
      </a>
      <header class="topbar">
        <div class="topbar__inner wrap">
          <Logo />
          {route.page === 'report' && <RepoSearch variant="bar" />}
          <nav class="topnav" aria-label="Main">
            <a class="topnav__link" href="/#how-it-works">
              How it works
            </a>
            <a class="topnav__link" href="/about" aria-current={current(route, 'about')}>
              About
            </a>
            <a class="topnav__link" href={SOURCE_REPO_URL} rel="noopener noreferrer">
              GitHub
            </a>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <div class="page" key={pageKey(route)}>
          <Page route={route} />
        </div>
      </main>
      <footer class="footer">
        <div class="footer__inner wrap">
          <p class="footer__line">Merovi tells you how likely a repo was built with AI, and shows the proof.</p>
          <nav class="footer__nav" aria-label="Footer">
            <a class="link" href="/privacy" aria-current={current(route, 'privacy')}>
              Privacy
            </a>
            <a class="link" href="/about" aria-current={current(route, 'about')}>
              About
            </a>
          </nav>
        </div>
      </footer>
    </>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case 'home':
      return <HomePage />;
    case 'about':
      return <AboutPage />;
    case 'privacy':
      return <PrivacyPage />;
    case 'report':
      return <ReportPage repo={route.repo} />;
    case 'not-found':
      return <NotFoundPage />;
  }
}
