/** Shown for paths that are neither a page nor /owner/repo. */
export function NotFoundPage() {
  return (
    <section>
      <h1>Page not found</h1>
      <p>
        <a href="/">Check a repo</a> instead.
      </p>
    </section>
  );
}
