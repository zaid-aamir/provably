/**
 * The Merovi logo, a link to the home page: a slate tile with a monoline "M" and a short blush
 * dash level with the M's middle point (the dash before a name in a credit, and a commit on a line), then
 * the wordmark "merovi". Colours and the hover tilt are in styles/shell.css.
 */
export function Logo() {
  return (
    <a class="logo" href="/" aria-label="Merovi, home">
      <svg class="logo__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect class="logo__tile" width="32" height="32" rx="9.5" />
        <path class="logo__letter" d="M14 22.4V9.6l4.4 7.4 4.4-7.4v12.8" />
        <path class="logo__dash" d="M7.7 17h2.4" />
      </svg>
      <span class="logo__word">merovi</span>
    </a>
  );
}
