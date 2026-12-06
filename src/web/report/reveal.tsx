/**
 * "Take me to this item" across the report's tabs.
 *
 * Items live inside tab panels, and a hidden panel cannot be scrolled to. So a link to an item
 * (a "Based on" link under a question, the SquashTrace help link, a #ev-... address) asks the
 * report to reveal it: open the tab that holds it, make sure it is rendered, scroll to it, focus
 * it and highlight it for a moment. ReportView owns the active tab and implements reveal().
 */
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Report } from '../../engine/types';

/** Tab ids, in display order. They are also the address hashes: /owner/repo#patterns. */
export const REPORT_TABS = ['evidence', 'patterns', 'questions', 'about-scan'] as const;
export type ReportTabId = (typeof REPORT_TABS)[number];

export function isReportTabId(id: string): id is ReportTabId {
  return (REPORT_TABS as readonly string[]).includes(id);
}

/** Element id of the note that explains SquashTrace (in the Evidence tab, when there is any). */
export const SQUASHTRACE_HELP_ID = 'squashtrace-help';

/**
 * Which tab holds the element with this id:
 *   "ev-<id>"   evidence and config files -> 'evidence'; unverified (tier C) items -> 'patterns'
 *   "pat-<id>"  -> 'patterns'
 * Anything else -> null.
 */
export function tabForElementId(elementId: string, report: Report): ReportTabId | null {
  if (elementId.startsWith('ev-')) {
    const id = elementId.slice('ev-'.length);
    if (report.evidence.some((e) => e.id === id) || report.repoEvidence.some((e) => e.id === id)) return 'evidence';
    if (report.unverified.some((e) => e.id === id)) return 'patterns';
    return null;
  }
  if (elementId.startsWith('pat-')) return 'patterns';
  return null;
}

export interface RevealApi {
  /** Open the tab that holds this element, then scroll to it, focus it and highlight it. */
  reveal: (elementId: string) => void;
  /**
   * The element being revealed (`n` goes up on every call, so revealing the same element twice
   * still counts as a change). Lists that render only their first items read this to make sure
   * the target is rendered.
   */
  target: { id: string; n: number } | null;
}

/**
 * Put a tab or item id in the address as "#id", without a new history entry.
 * Browsers limit how often a page may change the address (Safari: 100 times in 30 seconds, then
 * history.replaceState throws), which an arrow key held down on the tabs can reach. The address
 * is only a convenience, so a refusal is ignored: the tab or item is still shown.
 */
export function rememberInAddress(id: string): void {
  try {
    history.replaceState(null, '', `#${id}`);
  } catch {
    // The address stays as it was.
  }
}

/** Outside a report (e.g. a part rendered by itself in a test) reveal() does nothing. */
export const RevealContext = createContext<RevealApi>({ reveal: () => {}, target: null });

export function useReveal(): RevealApi {
  return useContext(RevealContext);
}

/**
 * onClick for a real <a href="#ev-..."> or <a href="#pat-..."> link to an item. The link keeps
 * its href (copyable, opens in a new tab with Ctrl/Cmd-click), but a plain click reveals the item
 * instead of relying on the browser scrolling to an element that may be in a hidden panel.
 */
export function useRevealLink(): (elementId: string) => (e: MouseEvent) => void {
  const { reveal } = useReveal();
  return (elementId) => (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    reveal(elementId);
    rememberInAddress(elementId);
  };
}
