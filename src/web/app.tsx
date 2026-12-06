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
import { SOURCE_REPO_URL } from './site';
import { Logo } from './ui/logo';
import { RepoSearch } from './ui/repo-search';

function titleFor(route: Route): string {
  switch (route.page) {
    case 'home':
      return 'Provably';
    case 'about':
      return 'About · Provably';
    case 'privacy':
      return 'Privacy · Provably';
    case 'report':
      return `${formatRepo(route.repo)} · Provably`;
    case 'not-found':
      return 'Not found · Provably';
  }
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
          <p class="footer__line">Provably tells you how much of a repo was built with AI, and shows the proof.</p>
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
