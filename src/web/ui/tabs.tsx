/**
 * Accessible tabs (WAI-ARIA tabs pattern, automatic activation: moving to a tab selects it).
 *
 * The parent owns which tab is active, so it can also switch tabs from code. All panels stay
 * mounted; the inactive ones carry the `hidden` attribute, so ids inside them always exist.
 *
 * The class names and the two custom properties below are a contract with the stylesheet:
 *   .tabs > .tabs-list[role=tablist] > button.tab[role=tab] > .tab-label (+ .tab-count)
 *   .tabs-list > .tabs-indicator    a 100px-wide bar the stylesheet moves with
 *                                   transform: translateX(var(--tab-x)) scaleX(var(--tab-scale))
 *   .tab-panel[role=tabpanel]
 * --tab-x and --tab-scale are set on .tabs-list through the DOM (el.style.setProperty), which the
 * site's Content-Security-Policy allows; style="" attributes and <style> tags are not allowed.
 * --tab-x is the selected tab's offsetLeft, so the stylesheet must keep .tabs-list positioned
 * (position: relative) and the indicator at left: 0 inside it, or the bar lands in the wrong place.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

export interface TabDef {
  id: string;
  label: string;
  /** A small number after the label, e.g. how many items the tab holds. */
  count?: number;
}

export interface TabsProps {
  /** Accessible name of the tab list, e.g. "Report sections". */
  label: string;
  /** Prefix for the element ids: "{idBase}-tab-{id}" and "{idBase}-panel-{id}". */
  idBase: string;
  tabs: TabDef[];
  /** Id of the selected tab. */
  active: string;
  onChange: (id: string) => void;
}

export interface TabPanelProps {
  idBase: string;
  id: string;
  /** Id of the selected tab: the panel is hidden unless it is this one. */
  active: string;
  children: ComponentChildren;
}

export const tabElementId = (idBase: string, id: string): string => `${idBase}-tab-${id}`;
export const panelElementId = (idBase: string, id: string): string => `${idBase}-panel-${id}`;

const countFmt = new Intl.NumberFormat('en-US');

const TAB_SELECTOR = '[role="tab"]';
const SELECTED_TAB_SELECTOR = '[role="tab"][aria-selected="true"]';

/** Tell the stylesheet where the selected tab is, so it can slide the indicator under it. */
function placeIndicator(list: HTMLElement | null): void {
  const tab = list?.querySelector<HTMLElement>(SELECTED_TAB_SELECTOR);
  if (!list || !tab) return;
  list.style.setProperty('--tab-x', `${tab.offsetLeft}px`);
  list.style.setProperty('--tab-scale', String(tab.offsetWidth / 100));
}

/** Sideways only (never moves the page): bring the selected tab into the visible part of the list. */
function scrollListToTab(list: HTMLElement, tab: HTMLElement): void {
  const left = tab.offsetLeft;
  const right = left + tab.offsetWidth;
  if (left < list.scrollLeft) list.scrollLeft = left;
  else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
}

export function Tabs({ label, idBase, tabs, active, onChange }: TabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  // The tab that can be reached with the Tab key (roving tabindex): the selected one.
  const reachable = tabs.some((t) => t.id === active) ? active : tabs[0]?.id;
  const tabKey = tabs.map((t) => t.id).join('|');

  // After every render: the selected tab, a label or a count may have changed.
  useLayoutEffect(() => {
    placeIndicator(listRef.current);
  });

  // Measure again when the layout changes without a render: window resize, the list or a tab
  // changing size, web fonts arriving. jsdom has no ResizeObserver and no document.fonts.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let alive = true;
    const measure = () => {
      if (alive) placeIndicator(list);
    };
    window.addEventListener('resize', measure);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(list);
      for (const tab of list.querySelectorAll(TAB_SELECTOR)) observer.observe(tab);
    }
    const fonts = (document as { fonts?: FontFaceSet }).fonts;
    if (fonts) void fonts.ready.then(measure, () => {});
    return () => {
      alive = false;
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [tabKey]);

  // Keep the selected tab in view inside the (sideways-scrolling) list.
  useLayoutEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>(SELECTED_TAB_SELECTOR);
    if (!list || !tab) return;
    if (!mounted.current) {
      // First render (e.g. a deep link to the last tab): scroll the list only, so the page
      // does not jump down to the tabs while it loads.
      mounted.current = true;
      scrollListToTab(list, tab);
      return;
    }
    tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    // Leave browser shortcuts alone (Alt+ArrowLeft is "Back").
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    let next: number;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.id);
    // Focus moves with the selection.
    listRef.current?.querySelectorAll<HTMLElement>(TAB_SELECTOR)[next]?.focus();
  };

  return (
    <div class="tabs">
      <div class="tabs-list" role="tablist" aria-label={label} ref={listRef}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            type="button"
            class="tab"
            role="tab"
            id={tabElementId(idBase, t.id)}
            aria-selected={t.id === active ? 'true' : 'false'}
            aria-controls={panelElementId(idBase, t.id)}
            tabIndex={t.id === reachable ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span class="tab-label">{t.label}</span>
            {t.count !== undefined && (
              <>
                {' '}
                <span class="tab-count">
                  {countFmt.format(t.count)}
                  <span class="visually-hidden">{t.count === 1 ? ' item' : ' items'}</span>
                </span>
              </>
            )}
          </button>
        ))}
        <span class="tabs-indicator" aria-hidden="true" />
      </div>
    </div>
  );
}

export function TabPanel({ idBase, id, active, children }: TabPanelProps) {
  return (
    <div
      class="tab-panel"
      role="tabpanel"
      id={panelElementId(idBase, id)}
      aria-labelledby={tabElementId(idBase, id)}
      tabIndex={0}
      hidden={id !== active}
    >
      {children}
    </div>
  );
}
