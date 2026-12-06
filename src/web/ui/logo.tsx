/**
 * The Provably logo, a link to the home page: a slate tile with a monoline "P" and a short blush
 * dash level with the P's bowl (the dash before a name in a credit, and a commit on a line), then
 * the wordmark "provably". Colours and the hover tilt are in styles/shell.css.
 */
export function Logo() {
  return (
    <a class="logo" href="/" aria-label="Provably, home">
      <svg class="logo__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect class="logo__tile" width="32" height="32" rx="9.5" />
        <path class="logo__letter" d="M14.6 9.6v12.8M14.6 9.6h4.4a3.5 3.5 0 0 1 0 7h-4.4" />
        <path class="logo__dash" d="M8.3 16.6h2.4" />
      </svg>
      <span class="logo__word">provably</span>
    </a>
  );
}
