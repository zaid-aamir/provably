import { useState } from 'preact/hooks';
import { parseRepoInput, reportPath } from '../../engine/repo';
import { navigate } from '../router';

/** A few public repos to try. Links only: Byline makes no claim about them until scanned. */
const EXAMPLES = ['facebook/react', 'vercel/next.js', 'anthropics/claude-code'] as const;

export const INVALID_INPUT_MESSAGE =
  'Enter a public GitHub repo, like owner/name or https://github.com/owner/name.';

/** Home page: one box, paste a repo link or owner/name, go to /owner/repo. */
export function HomePage() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: Event) => {
    e.preventDefault();
    const ref = parseRepoInput(value);
    if (!ref) {
      setError(
        value.trim() === '' ? 'Paste a GitHub repo link or type owner/name first.' : INVALID_INPUT_MESSAGE,
      );
      return;
    }
    setError(null);
    navigate(reportPath(ref));
  };

  return (
    <section class="home">
      <h1>Byline</h1>
      <p class="lede">See how much of a public GitHub repo is declared AI work, with every claim linked to its proof.</p>

      <form class="repo-form" onSubmit={onSubmit} noValidate>
        <label for="repo">GitHub repo</label>
        <div class="repo-form-row">
          <input
            id="repo"
            name="repo"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellcheck={false}
            placeholder="owner/name or https://github.com/owner/name"
            value={value}
            onInput={(e) => {
              setValue(e.currentTarget.value);
              if (error) setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'repo-error repo-hint' : 'repo-hint'}
          />
          <button type="submit">Check</button>
        </div>
        <p id="repo-hint" class="hint">
          Public repos only. A scan takes 10 to 30 seconds the first time.
        </p>
        {error && (
          <p id="repo-error" class="form-error" role="alert">
            {error}
          </p>
        )}
      </form>

      <p class="examples">
        Try:{' '}
        {EXAMPLES.map((name, i) => {
          const [owner = '', repo = ''] = name.split('/');
          return (
            <span key={name}>
              {i > 0 && ', '}
              <a href={reportPath({ owner, name: repo })}>{name}</a>
            </span>
          );
        })}
      </p>

      <h2>How it works</h2>
      <p>
        Byline reads a repo&apos;s recent commits and merged pull requests on GitHub and looks for places where AI use
        was declared: an AI tool&apos;s own signature (like a <code>Co-authored-by</code> line from Claude or Copilot,
        or a pull request opened by an AI agent), or a person ticking a box that says AI helped. It reports{' '}
        <strong>at least</strong> how much declared AI use it found, and links every item to its proof on GitHub.
        Undeclared AI use leaves no trace, so it can&apos;t be seen here. Things that only look AI-like are shown
        separately and never change the number. <a href="/about">Read more about how it works</a>.
      </p>
    </section>
  );
}
