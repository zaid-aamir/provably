/**
 * The Tabs component by itself (WAI-ARIA tabs pattern, automatic activation).
 * How the report uses it is covered in report-tabs.test.tsx.
 */
import { act, fireEvent, render, screen } from '@testing-library/preact';
import axe from 'axe-core';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { panelElementId, tabElementId, TabPanel, Tabs, type TabDef } from '../../src/web/ui/tabs';

const TABS: TabDef[] = [
  { id: 'one', label: 'One', count: 1640 },
  { id: 'two', label: 'Two' },
  { id: 'three', label: 'Three', count: 1 },
];

/** A parent that owns the active tab, as the report does. */
function Harness({ initial = 'one', onChange }: { initial?: string; onChange?: (id: string) => void }) {
  const [active, setActive] = useState(initial);
  return (
    <div>
      <Tabs
        label="Sections"
        idBase="demo"
        tabs={TABS}
        active={active}
        onChange={(id) => {
          onChange?.(id);
          setActive(id);
        }}
      />
      {TABS.map((t) => (
        <TabPanel key={t.id} idBase="demo" id={t.id} active={active}>
          <p id={`inside-${t.id}`}>Panel {t.label}</p>
        </TabPanel>
      ))}
      <button type="button" onClick={() => setActive('three')}>
        Jump to three
      </button>
    </div>
  );
}

const tab = (id: string) => document.getElementById(tabElementId('demo', id))!;
const panel = (id: string) => document.getElementById(panelElementId('demo', id))!;
const list = () => screen.getByRole('tablist');

function expectSelected(id: string) {
  for (const t of TABS) {
    expect(tab(t.id)).toHaveAttribute('aria-selected', t.id === id ? 'true' : 'false');
    expect(tab(t.id)).toHaveAttribute('tabindex', t.id === id ? '0' : '-1');
    if (t.id === id) expect(panel(t.id)).not.toHaveAttribute('hidden');
    else expect(panel(t.id)).toHaveAttribute('hidden');
  }
}

/** jsdom has no layout: pretend each tab is 90px wide (the third 120px), 8px apart, from 16px. */
function fakeLayout(widths: Record<string, number> = { one: 90, two: 90, three: 120 }) {
  const left = (id: string): number => {
    let x = 16;
    for (const t of TABS) {
      if (tabElementId('demo', t.id) === id) return x;
      x += (widths[t.id] ?? 0) + 8;
    }
    return 0;
  };
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return left(this.id);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return widths[this.id.replace('demo-tab-', '')] ?? 0;
  });
  return widths;
}

const indicatorVars = () => ({
  x: list().style.getPropertyValue('--tab-x'),
  scale: list().style.getPropertyValue('--tab-scale'),
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  Reflect.deleteProperty(document, 'fonts');
});

describe('Tabs: roles and wiring', () => {
  it('renders a named tab list with one tab per definition', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.id)).toEqual(['demo-tab-one', 'demo-tab-two', 'demo-tab-three']);
    for (const t of tabs) {
      expect(t.tagName).toBe('BUTTON');
      expect(t).toHaveAttribute('type', 'button');
    }
  });

  it('names a tab by its label, plus its count when it has one', () => {
    render(<Harness />);
    // (Testing Library drops the space inside the visually hidden " items"; browsers keep it.)
    expect(screen.getByRole('tab', { name: /^One 1,640 ?items$/ })).toBe(tab('one'));
    expect(screen.getByRole('tab', { name: 'Two' })).toBe(tab('two'));
    expect(screen.getByRole('tab', { name: /^Three 1 ?item$/ })).toBe(tab('three'));
    expect(tab('one').textContent).toBe('One 1,640 items');
    expect(tab('three').textContent).toBe('Three 1 item');
    expect(tab('two').querySelector('.tab-count')).toBeNull();
  });

  it('marks the selected tab with aria-selected and a roving tabindex', () => {
    render(<Harness initial="two" />);
    expectSelected('two');
  });

  it('wires each tab to its panel with aria-controls and aria-labelledby', () => {
    render(<Harness />);
    for (const t of TABS) {
      expect(tab(t.id)).toHaveAttribute('aria-controls', `demo-panel-${t.id}`);
      expect(panel(t.id)).toHaveAttribute('role', 'tabpanel');
      expect(panel(t.id)).toHaveAttribute('aria-labelledby', `demo-tab-${t.id}`);
      expect(panel(t.id)).toHaveAttribute('tabindex', '0');
    }
    // The open panel takes its name from its tab.
    expect(screen.getByRole('tabpanel', { name: /^One 1,640 ?items$/ })).toBe(panel('one'));
  });

  it('keeps every panel mounted and hides the inactive ones', () => {
    render(<Harness />);
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(3);
    for (const t of TABS) expect(document.getElementById(`inside-${t.id}`)).not.toBeNull();
    expect(panel('one')).toBeVisible();
    expect(panel('two')).not.toBeVisible();
    expect(panel('two')).toContainElement(document.getElementById('inside-two'));
  });

  it('uses the class names the stylesheet relies on', () => {
    const { container } = render(<Harness />);
    const tabsList = container.querySelector('.tabs > .tabs-list[role="tablist"]');
    expect(tabsList).not.toBeNull();
    expect(tabsList!.querySelectorAll(':scope > button.tab[role="tab"]')).toHaveLength(3);
    expect(tab('one').querySelector(':scope > .tab-label')).toHaveTextContent('One');
    expect(tab('one').querySelector(':scope > .tab-count')).toHaveTextContent('1,640 items');
    expect(tab('one').querySelector('.tab-count > .visually-hidden')).toHaveTextContent('items');
    const indicator = tabsList!.lastElementChild!;
    expect(indicator).toHaveClass('tabs-indicator');
    expect(indicator).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelectorAll('.tab-panel[role="tabpanel"]')).toHaveLength(3);
    // The site's CSP forbids style="" attributes written as markup and <style> tags.
    expect(container.querySelector('style')).toBeNull();
  });

  it('has no accessibility violations, whichever tab is open', async () => {
    const { container } = render(<Harness />);
    for (const t of TABS) {
      fireEvent.click(tab(t.id));
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    }
  });
});

describe('Tabs: selecting', () => {
  it('selects a tab on click and tells the parent', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(tab('two'));
    expect(onChange).toHaveBeenCalledWith('two');
    expectSelected('two');
    expect(screen.getByRole('tabpanel', { name: 'Two' })).toHaveTextContent('Panel Two');
  });

  it('lets the parent switch tabs from code', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Jump to three' }));
    expectSelected('three');
  });

  it('moves with ArrowRight and ArrowLeft, wrapping at both ends, and focus follows', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    tab('one').focus();

    fireEvent.keyDown(tab('one'), { key: 'ArrowRight' });
    expectSelected('two');
    expect(tab('two')).toHaveFocus();

    fireEvent.keyDown(tab('two'), { key: 'ArrowRight' });
    expectSelected('three');
    expect(tab('three')).toHaveFocus();

    fireEvent.keyDown(tab('three'), { key: 'ArrowRight' });
    expectSelected('one');
    expect(tab('one')).toHaveFocus();

    fireEvent.keyDown(tab('one'), { key: 'ArrowLeft' });
    expectSelected('three');
    expect(tab('three')).toHaveFocus();

    fireEvent.keyDown(tab('three'), { key: 'ArrowLeft' });
    expectSelected('two');
    expect(tab('two')).toHaveFocus();

    expect(onChange.mock.calls.map((c) => c[0] as string)).toEqual(['two', 'three', 'one', 'three', 'two']);
  });

  it('goes to the first tab with Home and the last with End', () => {
    render(<Harness initial="two" />);
    tab('two').focus();
    fireEvent.keyDown(tab('two'), { key: 'End' });
    expectSelected('three');
    expect(tab('three')).toHaveFocus();
    fireEvent.keyDown(tab('three'), { key: 'Home' });
    expectSelected('one');
    expect(tab('one')).toHaveFocus();
  });

  it('handles only its own keys', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    // fireEvent returns false when the handler called preventDefault().
    expect(fireEvent.keyDown(tab('one'), { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(tab('two'), { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(tab('two'), { key: 'a' })).toBe(true);
    expect(fireEvent.keyDown(tab('two'), { key: 'Tab' })).toBe(true);
    // Browser shortcuts stay with the browser (Alt+ArrowLeft is "Back").
    expect(fireEvent.keyDown(tab('two'), { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(tab('two'), { key: 'ArrowRight', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(tab('two'), { key: 'ArrowRight', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(tab('two'), { key: 'End', shiftKey: true })).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    expectSelected('two');
  });
});

describe('Tabs: sliding indicator', () => {
  it('sets --tab-x and --tab-scale on the tab list from the selected tab', () => {
    fakeLayout();
    render(<Harness />);
    expect(indicatorVars()).toEqual({ x: '16px', scale: '0.9' });
    fireEvent.click(tab('three'));
    // 16 + 90 + 8 + 90 + 8 = 212; 120px wide -> 1.2 times the 100px bar.
    expect(indicatorVars()).toEqual({ x: '212px', scale: '1.2' });
    // Set through the DOM only: the list's markup carries no layout of its own.
    expect(list().querySelector('[style]')).toBeNull();
  });

  it('measures again when the window is resized', () => {
    const widths = fakeLayout();
    render(<Harness initial="two" />);
    expect(indicatorVars()).toEqual({ x: '114px', scale: '0.9' });
    widths.one = 50;
    widths.two = 70;
    fireEvent(window, new Event('resize'));
    expect(indicatorVars()).toEqual({ x: '74px', scale: '0.7' });
  });

  it('measures again when a ResizeObserver reports a change, and stops when unmounted', async () => {
    const observed: Element[] = [];
    const callbacks: Array<() => void> = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          callbacks.push(cb);
        }
        observe(el: Element) {
          observed.push(el);
        }
        unobserve() {}
        disconnect = disconnect;
      },
    );
    const widths = fakeLayout();
    const { unmount } = render(<Harness />);
    expect(observed).toContain(list());
    for (const t of TABS) expect(observed).toContain(tab(t.id));

    widths.one = 200;
    callbacks[0]!();
    expect(indicatorVars()).toEqual({ x: '16px', scale: '2' });

    const tabsList = list();
    // (Preact runs effect cleanups after the next paint; act() does not wait for one.)
    await act(() => unmount());
    expect(disconnect).toHaveBeenCalledTimes(1);
    // A late callback or resize after unmount changes nothing and does not throw.
    widths.one = 300;
    callbacks[0]!();
    fireEvent(window, new Event('resize'));
    expect(tabsList.style.getPropertyValue('--tab-scale')).toBe('2');
  });

  it('measures again once web fonts are ready', async () => {
    let fontsReady = () => {};
    const ready = new Promise<void>((resolve) => {
      fontsReady = resolve;
    });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    const widths = fakeLayout();
    render(<Harness />);
    expect(indicatorVars().scale).toBe('0.9');
    widths.one = 110;
    fontsReady();
    await ready;
    await Promise.resolve();
    expect(indicatorVars().scale).toBe('1.1');
  });

  it('works where there is no layout, ResizeObserver, document.fonts or scrollIntoView (jsdom)', () => {
    expect(typeof ResizeObserver).toBe('undefined');
    expect((document as { fonts?: unknown }).fonts).toBeUndefined();
    expect((HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView).toBeUndefined();
    render(<Harness />);
    fireEvent.click(tab('two'));
    fireEvent(window, new Event('resize'));
    expectSelected('two');
    expect(indicatorVars()).toEqual({ x: '0px', scale: '0' });
  });
});

describe('Tabs: keeping the selected tab in view', () => {
  it('scrolls the newly selected tab into view inside the list, but not on first render', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
    render(<Harness />);
    expect(scrollIntoView).not.toHaveBeenCalled();

    fireEvent.click(tab('three'));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(tab('three'));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });

    // Also when the parent switches tabs from code.
    fireEvent.click(tab('one'));
    fireEvent.click(screen.getByRole('button', { name: 'Jump to three' }));
    expect(scrollIntoView).toHaveBeenCalledTimes(3);
    expect(scrollIntoView.mock.instances[2]).toBe(tab('three'));
  });

  it('on first render scrolls only the list sideways, so the page does not jump', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
    fakeLayout();
    // The list is 150px wide: the third tab (212px to 332px) starts out of view.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(150);
    render(<Harness initial="three" />);
    expect(list().scrollLeft).toBe(332 - 150);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
