import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { HomePage, INVALID_INPUT_MESSAGE } from '../../src/web/pages/home';

describe('HomePage', () => {
  it('has one repo input, a short explanation and example links', () => {
    render(<HomePage />);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'How it works' })).toBeInTheDocument();
    const example = screen.getByRole('link', { name: 'facebook/react' });
    expect(example).toHaveAttribute('href', '/facebook/react');
  });

  it.each([
    ['owner/name', 'facebook/react', '/facebook/react'],
    ['a full URL', 'https://github.com/vercel/next.js/tree/canary', '/vercel/next.js'],
    ['a .git clone URL', 'git@github.com:example-org/widget.git', '/example-org/widget'],
    ['a reserved owner name', 'api/thing', '/-/api/thing'],
  ])('navigates to the report page for %s', (_label, input, path) => {
    render(<HomePage />);
    fireEvent.input(screen.getByLabelText('GitHub repo'), { target: { value: input } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(location.pathname).toBe(path);
  });

  it('explains invalid input and stays on the page', () => {
    render(<HomePage />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.input(box, { target: { value: 'https://gitlab.com/a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('alert')).toHaveTextContent(INVALID_INPUT_MESSAGE);
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(location.pathname).toBe('/');
  });

  it('asks for input when the box is empty', () => {
    render(<HomePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste a GitHub repo link');
  });

  it('clears the message once the visitor types again', () => {
    render(<HomePage />);
    const box = screen.getByLabelText('GitHub repo');
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.input(box, { target: { value: 'f' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
