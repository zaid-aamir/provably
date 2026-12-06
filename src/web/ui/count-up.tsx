/**
 * A whole number that counts up from 0 when it first appears (the big figures of a report).
 *
 * In a real browser it runs on requestAnimationFrame with an ease-out. Where nothing may move
 * (reduced motion) or nothing can (tests in jsdom) it shows the final number from the first
 * render. While it is counting, screen readers are given the final number only, so nobody is
 * read a number that is still changing.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { canAnimate } from './motion';

export interface CountUpProps {
  /** The number to end on. */
  value: number;
  /** How long the count takes. */
  durationMs?: number;
  /** Wait this long before starting (to follow a card's entrance). */
  delayMs?: number;
}

const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);

export function CountUp({ value, durationMs = 1000, delayMs = 0 }: CountUpProps) {
  const animate = canAnimate() && durationMs > 0;
  // The number on screen while counting. Without animation it is not used: `value` is shown.
  const [counted, setCounted] = useState(() => (animate ? 0 : value));
  const shown = animate ? counted : value;
  // Where a new count starts from: what is on screen now.
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const from = shownRef.current;
    if (!animate || from === value) {
      // Keep the counter in step, so a later count (if motion is switched on) starts from here.
      setCounted(value);
      return;
    }
    let frame = 0;
    let startedAt: number | null = null;
    const tick = (now: number) => {
      startedAt ??= now;
      const t = Math.min(1, (now - startedAt) / durationMs);
      setCounted(t === 1 ? value : Math.round(from + (value - from) * easeOut(t)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    const timer = setTimeout(() => {
      frame = requestAnimationFrame(tick);
    }, delayMs);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [value, durationMs, delayMs, animate]);

  if (shown === value) return <span class="count-up">{value}</span>;
  return (
    <span class="count-up">
      <span aria-hidden="true">{shown}</span>
      <span class="visually-hidden">{value}</span>
    </span>
  );
}
