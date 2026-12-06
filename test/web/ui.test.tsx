/**
 * The shared pieces every page builds on: the search box (both sizes), the copy button, the
 * count-up, the logo, the icons, the branch-line nodes, the page head and the motion helpers.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageHead } from '../../src/web/report/page-head';
import { COPIED_HOLD_MS, COPY_FAILED_MESSAGE, CopyButton } from '../../src/web/ui/copy-button';
import { CountUp } from '../../src/web/ui/count-up';
import { RailNode, type RailNodeKind } from '../../src/web/ui/graph';
import { Icon, type IconName } from '../../src/web/ui/icons';
import { Logo } from '../../src/web/ui/logo';
import { canAnimate, prefersReducedMotion, stagger } from '../../src/web/ui/motion';
import { EMPTY_INPUT_MESSAGE, INVALID_INPUT_MESSAGE, RepoSearch } from '../../src/web/ui/repo-search';

/** Pretend to be a real browser that can say whether the visitor wants less motion. */
function stubMatchMedia(reducedMotion: boolean): void {
  (window as { matchMedia?: unknown }).matchMedia = (query: string) => ({
    matches: reducedMotion && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
}

function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

/** Let promises that are already settled run their "then", and draw what they changed. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

afterEach(() => {
  vi.useRealTimers();
  delete (window as { matchMedia?: unknown }).matchMedia;
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe('RepoSearch, hero', () => {
  it('has one labelled box, the button "Check repo" and the hint line', () => {
    const { container } = render(<RepoSearch variant="hero" />);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    const box = screen.getByLabelText('GitHub repo');
    expect(box).toHaveClass('search__input');
    expect(box).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: 'Check repo' })).toHaveAttribute('type', 'submit');
    expect(screen.getByText('Public repos only. A scan takes 10 to 30 seconds the first time.')).toHaveClass('search__hint');
    expect(box).toHaveAccessibleDescription('Public repos only. A scan takes 10 to 30 seconds the first time.');
    expect(container.querySelector('form.search')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['owner/name', 'facebook/react', '/facebook/react'],
    ['a full URL', 'https://github.com/vercel/next.js/tree/canary', '/vercel/next.js'],
    ['a .git clone URL', 'git@github.com:example-org/widget.git', '/example-org/widget'],
    ['a reserved owner name', 'api/thing', '/-/api/thing'],
  ])('goes to the report page for %s', (_label, input, path) => {
    render(<RepoSearch variant="hero" />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: input } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(location.pathname).toBe(path);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains input that is not a GitHub repo, marks the box and stays on the page', () => {
    render(<RepoSearch variant="hero" />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.input(box, { target: { value: 'https://gitlab.com/a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(INVALID_INPUT_MESSAGE);
    expect(alert).toHaveClass('form-error');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    // The box is described by the error first, then the hint.
    expect(box.getAttribute('aria-describedby')).toBe(`${alert.id} repo-hint`);
    expect(document.getElementById('repo-hint')).not.toBeNull();
    expect(location.pathname).toBe('/');
  });

  it('asks for input when the box is empty, and clears the message once the visitor types', () => {
    render(<RepoSearch variant="hero" />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(screen.getByRole('alert')).toHaveTextContent(EMPTY_INPUT_MESSAGE);
    fireEvent.input(box, { target: { value: 'f' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box).not.toHaveAttribute('aria-invalid');
    expect(box).toHaveAttribute('aria-describedby', 'repo-hint');
  });

  it('says the messages in plain words', () => {
    expect(INVALID_INPUT_MESSAGE).toBe('Enter a public GitHub repo, like owner/name or https://github.com/owner/name.');
    expect(EMPTY_INPUT_MESSAGE).toBe('Paste a GitHub repo link or type owner/name first.');
  });
});

describe('RepoSearch, bar', () => {
  it('has the label "Check another repo" and the button "Check"', () => {
    const { container } = render(<RepoSearch variant="bar" />);
    const box = screen.getByLabelText('Check another repo');
    expect(box).toHaveClass('topsearch__input');
    expect(screen.getByRole('button', { name: 'Check' })).toHaveAttribute('type', 'submit');
    expect(container.querySelector('form.topsearch')).not.toBeNull();
    // The hint line belongs to the big box only.
    expect(screen.queryByText(/Public repos only/)).toBeNull();
  });

  it('goes to the report page and clears itself', () => {
    render(<RepoSearch variant="bar" />);
    const box = screen.getByLabelText('Check another repo');
    fireEvent.input(box, { target: { value: 'https://github.com/vitejs/vite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(location.pathname).toBe('/vitejs/vite');
    expect(box).toHaveValue('');
  });

  it('shows its error in a slip under the box and keeps what was typed', () => {
    render(<RepoSearch variant="bar" />);
    const box = screen.getByLabelText('Check another repo');
    fireEvent.input(box, { target: { value: 'not a repo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(INVALID_INPUT_MESSAGE);
    expect(alert).toHaveClass('topsearch__error');
    expect(alert.closest('form')).toHaveClass('topsearch');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAttribute('aria-describedby', alert.id);
    expect(box).toHaveValue('not a repo');
    expect(location.pathname).toBe('/');

    fireEvent.input(box, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('alert')).toHaveTextContent(EMPTY_INPUT_MESSAGE);
  });

  it('can share a page with the big box: every id is used once', () => {
    const { container } = render(
      <div>
        <RepoSearch variant="bar" />
        <RepoSearch variant="hero" />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    const ids = Array.from(container.querySelectorAll('[id]')).map((el) => el.id);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    expect(new Set(ids).size).toBe(ids.length);
    // And the two search landmarks have different names.
    const names = screen.getAllByRole('search').map((el) => el.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(2);
  });
});

describe('CopyButton', () => {
  it('copies the value, swaps to "Copied!", announces it, then goes back', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async (_text: string) => {});
    stubClipboard(writeText);
    render(<CopyButton value="https://provably.example/example-org/widget" label="Share report" class="btn--blush" />);
    const button = screen.getByRole('button', { name: 'Share report' });
    const status = screen.getByRole('status');
    expect(button).toHaveClass('btn', 'copy', 'btn--blush');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-state', 'idle');
    expect(status.textContent).toBe('');
    expect(status).toHaveClass('visually-hidden');
    // Both labels are in the button for the swap; only the real one is its name.
    expect(button.querySelector('.copy__swap .copy__label')).toHaveTextContent('Share report');
    expect(button.querySelector('.copy__swap .copy__done')).toHaveTextContent('Copied!');
    expect(button.querySelector('.copy__done')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(button);
    await settle();
    expect(writeText).toHaveBeenCalledWith('https://provably.example/example-org/widget');
    expect(button).toHaveAttribute('data-state', 'copied');
    expect(status).toHaveTextContent('Copied!');
    expect(screen.getByRole('button', { name: 'Share report' })).toBe(button);

    await act(() => {
      vi.advanceTimersByTime(COPIED_HOLD_MS - 1);
    });
    expect(button).toHaveAttribute('data-state', 'copied');
    await act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(button).toHaveAttribute('data-state', 'idle');
    expect(status.textContent).toBe('');
    expect(COPIED_HOLD_MS).toBe(1800);
  });

  it('takes its own "copied" label and announcement', async () => {
    stubClipboard(async () => {});
    render(<CopyButton value="x" label="Copy Markdown" copiedLabel="Done" announce="Badge Markdown copied." />);
    const button = screen.getByRole('button', { name: 'Copy Markdown' });
    expect(button.querySelector('.copy__done')).toHaveTextContent('Done');
    fireEvent.click(button);
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Badge Markdown copied.');
  });

  it('says how to copy by hand when the browser refuses, and tells its owner', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')));
    const onCopyFail = vi.fn();
    render(<CopyButton value="x" label="Copy link" onCopyFail={onCopyFail} />);
    const button = screen.getByRole('button', { name: 'Copy link' });
    fireEvent.click(button);
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Press Ctrl+C (or Cmd+C) to copy.');
    expect(COPY_FAILED_MESSAGE).toBe('Press Ctrl+C (or Cmd+C) to copy.');
    expect(onCopyFail).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('data-state', 'failed');
  });

  it('takes the same path where there is no clipboard at all', async () => {
    render(<CopyButton value="x" label="Copy link" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent(COPY_FAILED_MESSAGE);
  });

  it('clears its timer when it is removed', async () => {
    vi.useFakeTimers();
    stubClipboard(async () => {});
    const { unmount } = render(<CopyButton value="x" label="Copy link" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await settle();
    const pending = vi.getTimerCount();
    expect(pending).toBeGreaterThan(0);
    // Preact runs effect clean-ups after the next paint, so let it flush.
    void act(() => {
      unmount();
    });
    expect(vi.getTimerCount()).toBeLessThan(pending);
  });
});

describe('CountUp', () => {
  const text = (container: Element) => container.querySelector('.count-up')?.textContent;

  it('shows the final number at once where nothing can animate (tests)', () => {
    const { container, rerender } = render(<CountUp value={31} />);
    expect(text(container)).toBe('31');
    expect(container.querySelector('.count-up')?.children).toHaveLength(0);
    rerender(<CountUp value={0} />);
    expect(text(container)).toBe('0');
    rerender(<CountUp value={19} />);
    expect(text(container)).toBe('19');
  });

  it('shows the final number at once for reduced motion', () => {
    stubMatchMedia(true);
    const { container } = render(<CountUp value={62} />);
    expect(text(container)).toBe('62');
  });

  it('counts up from 0 in a real browser, giving screen readers the final number throughout', async () => {
    stubMatchMedia(false);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const frame = (now: number) =>
      act(() => {
        const run = frames;
        frames = [];
        for (const cb of run) cb(now);
      });

    const { container, unmount } = render(<CountUp value={31} durationMs={1000} delayMs={200} />);
    const moving = () => container.querySelector('.count-up > [aria-hidden="true"]')?.textContent;
    const spoken = () => container.querySelector('.count-up > .visually-hidden')?.textContent;
    expect(moving()).toBe('0');
    expect(spoken()).toBe('31');

    // Nothing moves before the delay is over.
    await act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(frames).toHaveLength(0);
    await act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(frames).toHaveLength(1);

    await frame(5000); // the first frame only starts the clock
    expect(moving()).toBe('0');
    await frame(5500); // half way through: an ease-out is already most of the way there
    const halfWay = Number(moving());
    expect(halfWay).toBeGreaterThan(16);
    expect(halfWay).toBeLessThan(31);
    expect(spoken()).toBe('31');
    await frame(6000);
    expect(text(container)).toBe('31');
    expect(container.querySelector('.count-up')?.children).toHaveLength(0);
    expect(frames).toHaveLength(0);

    void act(() => {
      unmount();
    });
    expect(cancel).toHaveBeenCalled();
  });
});

describe('Logo', () => {
  it('is a link to the home page with the mark and the wordmark', () => {
    render(<Logo />);
    const logo = screen.getByRole('link', { name: 'Provably, home' });
    expect(logo).toHaveAttribute('href', '/');
    expect(logo).toHaveClass('logo');
    expect(logo.querySelector('.logo__word')).toHaveTextContent('provably');
    const mark = logo.querySelector('svg.logo__mark');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    for (const part of ['.logo__tile', '.logo__letter', '.logo__dash']) expect(mark?.querySelector(part)).not.toBeNull();
  });
});

describe('Icon', () => {
  const NAMES: IconName[] = ['arrow-left', 'check', 'copy', 'link', 'badge', 'search', 'info', 'clock', 'lock', 'alert'];

  it.each(NAMES)('%s is a hidden drawing', (name) => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveClass('icon');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '18');
    expect(svg).toHaveAttribute('height', '18');
    expect(svg?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
  });

  it('takes a size, and every icon has its own drawing', () => {
    const { container } = render(<Icon name="check" size={14} />);
    expect(container.querySelector('svg')).toHaveAttribute('width', '14');
    const drawings = NAMES.map((name) => {
      const { container: c, unmount } = render(<Icon name={name} />);
      const d = c.querySelector('path')?.getAttribute('d');
      unmount();
      return d;
    });
    expect(new Set(drawings).size).toBe(NAMES.length);
  });
});

describe('RailNode', () => {
  /** What each kind is drawn with (classes in styles/base.css). */
  const PARTS: Record<RailNodeKind, string[]> = {
    main: ['.node__dot'],
    squash: ['.node__branch', '.node__ring', '.node__credit'],
    empty: ['.node__ring.node__ring--dashed'],
    pending: ['.node__ring.node__ring--dashed.node__ring--pending'],
    active: ['.node__pulse', '.node__ring.node__ring--active', '.node__core'],
    done: ['.node__credit', '.node__tick'],
  };

  it.each(Object.keys(PARTS) as RailNodeKind[])('%s', (kind) => {
    const { container } = render(<RailNode kind={kind} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveClass('rail-node', `rail-node--${kind}`);
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    // 24 units tall, the line through x = 12; only the squash node reaches out to the side.
    expect(svg).toHaveAttribute('viewBox', kind === 'squash' ? '0 0 40 24' : '0 0 24 24');
    for (const part of PARTS[kind]) expect(svg?.querySelector(part), part).not.toBeNull();
    expect(svg?.children).toHaveLength(PARTS[kind].length);
    expect(container.textContent).toBe('');
  });

  it('keeps dashed for "not on the record" and solid for "on the record"', () => {
    const { container } = render(
      <div>
        <RailNode kind="main" />
        <RailNode kind="squash" />
        <RailNode kind="done" />
      </div>,
    );
    expect(container.querySelector('.node__ring--dashed')).toBeNull();
    // The squash commit itself is a hollow ring on the line; its credit hangs on the side branch.
    const squash = container.querySelector('.rail-node--squash')!;
    expect(squash.querySelector('.node__ring')).toHaveAttribute('cx', '12');
    expect(Number(squash.querySelector('.node__credit')?.getAttribute('cx'))).toBeGreaterThan(12);
  });
});

describe('PageHead', () => {
  it('has the way back, then the repo name as the page heading', () => {
    const { container } = render(<PageHead owner="example-org" name="widget" />);
    const back = screen.getByRole('link', { name: 'New search' });
    expect(back).toHaveAttribute('href', '/');
    expect(back).toHaveClass('back-link');
    expect(back.querySelector('svg.icon')).toHaveAttribute('aria-hidden', 'true');

    const heading = screen.getByRole('heading', { level: 1, name: 'example-org/widget' });
    expect(heading.textContent).toBe('example-org/widget');
    expect(heading).toHaveClass('repohead__name');
    expect(heading.querySelector('.repohead__owner')?.textContent).toBe('example-org/');
    expect(back.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // No empty boxes when there is no sub line and there are no actions.
    expect(container.querySelector('.repohead__meta')).toBeNull();
    expect(container.querySelector('.repohead__actions')).toBeNull();
  });

  it('puts the sub line under the name and the actions beside it', () => {
    const { container } = render(
      <PageHead
        owner="example-org"
        name="widget"
        sub={<span>Scanned 2 hours ago</span>}
        actions={<button type="button">Share report</button>}
      />,
    );
    const head = container.querySelector<HTMLElement>('.repohead')!;
    expect(within(head.querySelector<HTMLElement>('.repohead__main .repohead__meta')!).getByText('Scanned 2 hours ago')).toBeInTheDocument();
    expect(within(head.querySelector<HTMLElement>('.repohead__actions')!).getByRole('button', { name: 'Share report' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('example-org/widget');
  });
});

describe('motion helpers', () => {
  it('stagger() gives the entrance classes their place in line, capped', () => {
    expect(stagger(0)).toEqual({ '--i': 0 });
    expect(stagger(3)).toEqual({ '--i': 3 });
    expect(stagger(40)).toEqual({ '--i': 12 });
    expect(stagger(40, 5)).toEqual({ '--i': 5 });
    expect(stagger(-2)).toEqual({ '--i': 0 });
  });

  it('stagger() reaches the element as a custom property, not a style string', () => {
    const { container } = render(<p style={stagger(4)}>row</p>);
    expect(container.querySelector('p')?.style.getPropertyValue('--i')).toBe('4');
  });

  it('nothing animates where there is no real browser', () => {
    expect(prefersReducedMotion()).toBe(false);
    expect(canAnimate()).toBe(false);
  });

  it('follows the visitor’s reduced-motion setting in a real browser', () => {
    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
    expect(canAnimate()).toBe(true);
    stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
    expect(canAnimate()).toBe(false);
  });
});
