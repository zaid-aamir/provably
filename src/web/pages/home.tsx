import { useState } from 'preact/hooks';
import { parseRepoInput, reportPath } from '../../engine/repo';
import { navigate } from '../router';

/** Placeholder home page: one box, paste a repo link. */
export function HomePage() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: Event) => {
    e.preventDefault();
    const ref = parseRepoInput(value);
    if (!ref) {
      setError('Enter a public GitHub repo, like owner/name or https://github.com/owner/name.');
      return;
    }
    setError(null);
    navigate(reportPath(ref));
  };

  return (
    <section>
      <h1>Byline</h1>
      <p>See how much of a public GitHub repo is declared AI work, with every claim linked to its proof.</p>
      <form onSubmit={onSubmit} noValidate>
        <label for="repo">GitHub repo</label>{' '}
        <input
          id="repo"
          name="repo"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellcheck={false}
          placeholder="owner/name"
          value={value}
          onInput={(e) => setValue(e.currentTarget.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'repo-error' : undefined}
        />{' '}
        <button type="submit">Check</button>
        {error && (
          <p id="repo-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
