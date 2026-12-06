/**
 * Motion helpers (docs/design.md, "Motion").
 *
 * Almost all motion is CSS (styles/motion.css), and the one prefers-reduced-motion block there
 * stops it. These helpers are for the few things JavaScript moves itself (the count-up, page
 * changes). They do nothing harmful where there is no real browser: tests run in jsdom, which
 * has no matchMedia, so canAnimate() is false there and components show their final state.
 */

/** True when the visitor asked their device for less motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** True in a real browser that may move things: it can animate, and the visitor allows motion. */
export function canAnimate(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    typeof window.requestAnimationFrame === 'function' &&
    !prefersReducedMotion()
  );
}

/**
 * The position of an item in a staggered entrance, for the entrance classes (.rise, .fade-in,
 * .pop-in, .row-in): <li class="row-in" style={stagger(i)}>. It sets the custom property --i,
 * which the Content-Security-Policy allows (it is set through the DOM, not a style string).
 * Capped, so the last row of a long list never waits long.
 */
export function stagger(i: number, max = 12): Record<string, number> {
  return { '--i': Math.max(0, Math.min(Math.floor(i), max)) };
}
