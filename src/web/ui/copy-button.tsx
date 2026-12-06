/**
 * A button that copies a piece of text.
 *
 * On success its label slides out and "Copied!" slides in, holds for 1.8 seconds, then the
 * label returns (styles/base.css, ".copy": both labels are always in the button and the
 * stylesheet swaps them by data-state). A hidden polite live region announces the copy to screen
 * readers; the button keeps its own name. If the browser refuses to copy, the live region says
 * how to copy by hand and onCopyFail runs (for example to select the text in a field).
 *
 * It renders two siblings: the <button> and the hidden status line.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

export interface CopyButtonProps {
  /** The text to copy. */
  value: string;
  /** The button's label, e.g. "Share report". */
  label: string;
  /** Shown in place of the label after a copy. */
  copiedLabel?: string;
  /** What screen readers hear after a copy (defaults to copiedLabel). */
  announce?: string;
  /** Extra classes for the button, e.g. "btn--blush". */
  class?: string;
  /** Runs when the browser would not copy. */
  onCopyFail?: () => void;
}

/** How long "Copied!" stays before the label returns. */
export const COPIED_HOLD_MS = 1800;

export const COPY_FAILED_MESSAGE = 'Press Ctrl+C (or Cmd+C) to copy.';

type CopyState = 'idle' | 'copied' | 'failed';

export function CopyButton({ value, label, copiedLabel = 'Copied!', announce, class: extraClass, onCopyFail }: CopyButtonProps) {
  const [state, setState] = useState<CopyState>('idle');
  // (window.setTimeout: a number in every setup, also where Node's timer types are loaded.)
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (!alive.current) return;
      setState('failed');
      onCopyFail?.();
      return;
    }
    if (!alive.current) return;
    setState('copied');
    timer.current = window.setTimeout(() => setState('idle'), COPIED_HOLD_MS);
  };

  const status = state === 'copied' ? (announce ?? copiedLabel) : state === 'failed' ? COPY_FAILED_MESSAGE : '';

  return (
    <>
      <button
        type="button"
        class={extraClass ? `btn copy ${extraClass}` : 'btn copy'}
        data-state={state}
        onClick={() => void copy()}
      >
        <span class="copy__swap">
          <span class="copy__label">{label}</span>
          <span class="copy__done" aria-hidden="true">
            {copiedLabel}
          </span>
        </span>
      </button>
      <span class="visually-hidden" role="status">
        {status}
      </span>
    </>
  );
}
