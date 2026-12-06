/**
 * The Byline logo, a link to the home page: a slate tile with a monoline "B" and a short blush
 * dash at the B's waist (the dash before a name in a credit, and a commit on a line), then the
 * wordmark "byline". Colours and the hover tilt are in styles/shell.css.
 */
export function Logo() {
  return (
    <a class="logo" href="/" aria-label="Byline, home">
      <svg class="logo__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect class="logo__tile" width="32" height="32" rx="9.5" />
        <path
          class="logo__b"
          d="M14.6 9.6v12.8M14.6 9.6h3.9a3.1 3.1 0 0 1 0 6.2h-3.9M14.6 15.8h4.9a3.3 3.3 0 0 1 0 6.6h-4.9"
        />
        <path class="logo__dash" d="M8.3 15.8h2.4" />
      </svg>
      <span class="logo__word">byline</span>
    </a>
  );
}
