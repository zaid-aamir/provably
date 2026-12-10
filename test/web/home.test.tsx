import { fireEvent, render, screen, within } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { MODEL } from '../../src/engine/estimate';
import { HomePage, INVALID_INPUT_MESSAGE } from '../../src/web/pages/home';
import { EXAMPLE_REPOS } from '../../src/web/site';
import { EMPTY_INPUT_MESSAGE } from '../../src/web/ui/repo-search';
import { FORBIDDEN_WORDING } from './helpers';

describe('HomePage', () => {
  it('has the headline, a lead sentence and one labelled repo box with its button', () => {
    render(<HomePage />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Was this repo built with AI?' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText(/Get its AI likelihood: how likely it was built with AI/)).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'GitHub repo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check repo' })).toBeInTheDocument();
    expect(screen.getByText(/Public repos only/)).toBeInTheDocument();
  });

  it('links each example repo to its report page, named exactly by the repo', () => {
    render(<HomePage />);
    expect(screen.getByText('Or try one')).toBeInTheDocument();
    expect(EXAMPLE_REPOS.length).toBeGreaterThan(0);
    for (const repo of EXAMPLE_REPOS) {
      expect(screen.getByRole('link', { name: repo })).toHaveAttribute('href', `/${repo}`);
    }
    expect(screen.getByRole('link', { name: 'vitejs/vite' })).toHaveAttribute('href', '/vitejs/vite');
  });

  it('explains how it works in three steps, with no controls inside them', () => {
    const { container } = render(<HomePage />);
    const heading = screen.getByRole('heading', { level: 2, name: 'How it works' });
    expect(heading).toHaveAttribute('id', 'how-it-works');

    const steps = Array.from(container.querySelectorAll<HTMLElement>('ol > li'));
    expect(steps).toHaveLength(3);
    const expected = [
      ['Paste a repo', "You don't need an account"],
      ['We read the patterns', 'up to 500 commits and 200 merged pull requests'],
      ['Get the AI likelihood, with proof', 'each linked to GitHub'],
    ] as const;
    expected.forEach(([title, fact], i) => {
      const step = steps[i]!;
      expect(within(step).getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
      expect(step).toHaveTextContent(fact);
      expect(within(step).queryByRole('link')).not.toBeInTheDocument();
      expect(within(step).queryByRole('button')).not.toBeInTheDocument();
      expect(within(step).queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  it('leads with the value, carries no caveats, and links the held-out result to the method', () => {
    render(<HomePage />);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Get its AI likelihood: how likely it was built with AI, from patterns across hundreds of');
    for (const phrase of [/can.t see/i, /may be higher/i, /never change the number/i, /not proof/i]) expect(text).not.toMatch(phrase);
    expect(screen.getByRole('link', { name: 'More about how Provably works' })).toHaveAttribute('href', '/about');
    const caught = screen.queryByRole('link', { name: /^Caught \d+% of AI-built test repos$/ });
    if (MODEL.heldOut) {
      expect(caught).toHaveTextContent(`Caught ${String(Math.round(MODEL.heldOut.aiCaught * 100))}% of AI-built test repos`);
      expect(caught).toHaveAttribute('href', '/about#estimate-accuracy');
    } else expect(caught).toBeNull();
  });

  it('describes the branch drawing in words and hides the drawn parts from screen readers', () => {
    const { container } = render(<HomePage />);
    const figure = container.querySelector('figure');
    expect(figure).not.toBeNull();
    const caption = figure!.querySelector('figcaption');
    expect(caption).toHaveTextContent('squash merge');
    expect(caption).toHaveTextContent('SquashTrace');
    // The labels are part of the picture: drawn for the eye, said once in the caption.
    const tag = screen.getByText('Found by SquashTrace');
    expect(tag.closest('[aria-hidden="true"]')).not.toBeNull();
    for (const label of ['main', 'Commit 505a73f', 'Squash merge #13567', 'Commit ba588a7']) {
      expect(screen.getByText(label).closest('[aria-hidden="true"]')).not.toBeNull();
    }
    // Nothing a keyboard can reach is hidden inside the drawing.
    expect(figure!.querySelectorAll('a, button, input')).toHaveLength(0);
  });

  it('never uses the forbidden wording, and has no inline style strings or style tags', () => {
    const { container } = render(<HomePage />);
    expect(document.body.textContent ?? '').not.toMatch(FORBIDDEN_WORDING);
    // No number is claimed about a repo before a scan: the only percentage is the held-out result.
    const text = (document.body.textContent ?? '').replace(/Caught \d+% of AI-built test repos/, '');
    expect(text).not.toMatch(/\d\s*%/);
    expect(container.querySelectorAll('style')).toHaveLength(0);
    // Stagger indexes are custom properties set through the DOM; nothing else may be inline.
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[style]'))) {
      const declarations = (el.getAttribute('style') ?? '').split(';').map((d) => d.trim());
      for (const declaration of declarations) {
        if (declaration !== '') expect(declaration).toMatch(/^--[\w-]+\s*:/);
      }
    }
  });

  it.each([
    ['owner/name', 'facebook/react', '/facebook/react'],
    ['a full URL', 'https://github.com/vercel/next.js/tree/canary', '/vercel/next.js'],
    ['a .git clone URL', 'git@github.com:example-org/widget.git', '/example-org/widget'],
    ['a reserved owner name', 'api/thing', '/-/api/thing'],
  ])('navigates to the report page for %s', (_label, input, path) => {
    render(<HomePage />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: input } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(location.pathname).toBe(path);
  });

  it('explains invalid input and stays on the page', () => {
    render(<HomePage />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.input(box, { target: { value: 'https://gitlab.com/a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(screen.getByRole('alert')).toHaveTextContent(INVALID_INPUT_MESSAGE);
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(location.pathname).toBe('/');
  });

  it('asks for input when the box is empty', () => {
    render(<HomePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(screen.getByRole('alert')).toHaveTextContent(EMPTY_INPUT_MESSAGE);
    expect(EMPTY_INPUT_MESSAGE).not.toBe(INVALID_INPUT_MESSAGE);
    expect(location.pathname).toBe('/');
  });

  it('clears the message once the visitor types again', () => {
    render(<HomePage />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.click(screen.getByRole('button', { name: 'Check repo' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.input(box, { target: { value: 'f' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
