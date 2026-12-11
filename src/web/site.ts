/**
 * Facts about the site that more than one page needs: where the source lives, where the
 * research is, and the repos offered as examples.
 */

/** The live site's address (no trailing slash): canonical links, link previews, the sitemap. */
export const SITE_URL = 'https://merovi.pages.dev';

/** Merovi's own source code. */
export const SOURCE_REPO_URL = 'https://github.com/zaid-aamir/merovi';

/** The research behind SquashTrace. */
export const SQUASHTRACE_REPORT_URL = 'https://github.com/zaid-aamir/merovi/blob/main/reference/squashtrace-report.md';

/** A few public repos to try. Links only: Merovi makes no claim about them until scanned. */
export const EXAMPLE_REPOS = ['vitejs/vite', 'biomejs/biome', 'PostHog/posthog', 'facebook/react'] as const;
