import { useEffect } from 'preact/hooks';
import { matchRoute, useLinkInterception, usePathname, type Route } from './router';
import { HomePage } from './pages/home';
import { AboutPage } from './pages/about';
import { PrivacyPage } from './pages/privacy';
import { ReportPage } from './pages/report';
import { NotFoundPage } from './pages/not-found';
import { formatRepo } from '../engine/repo';

function titleFor(route: Route): string {
  switch (route.page) {
    case 'home':
      return 'Byline';
    case 'about':
      return 'About · Byline';
    case 'privacy':
      return 'Privacy · Byline';
    case 'report':
      return `${formatRepo(route.repo)} · Byline`;
    case 'not-found':
      return 'Not found · Byline';
  }
}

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
      <header>
        <nav aria-label="Main">
          <a class="brand" href="/">
            Byline
          </a>
          <a href="/about">About</a>
          <a href="/privacy">Privacy</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <Page route={route} />
      </main>
      <footer class="site-footer">
        <p>
          Byline shows <strong>declared</strong> AI use in public GitHub repos. Undeclared AI use is invisible by
          design. No accounts, ads or tracking.
        </p>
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
