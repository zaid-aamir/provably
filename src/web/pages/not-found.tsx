import { BranchEnd, ExampleRepos } from '../report/error-state';

/**
 * Shown for paths that are neither a page nor /owner/repo. The same friendly card as a
 * report error (states.css), without the alert role: nothing went wrong while the visitor
 * was waiting, the address just leads nowhere.
 */
export function NotFoundPage() {
  return (
    <section class="notfound page-frame">
      <div class="state rise">
        <div class="state__main">
          <BranchEnd />
          <h1 class="state__title">Page not found</h1>
          <p class="state__text">
            That address is not a page or a GitHub repo. A report address looks like <code>/owner/name</code>.
          </p>
          <div class="state__actions">
            <a class="btn btn--large" href="/">
              Try another repo
            </a>
          </div>
        </div>
        <ExampleRepos />
      </div>
    </section>
  );
}
