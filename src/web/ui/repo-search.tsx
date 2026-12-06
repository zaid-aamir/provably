/**
 * The repo search box, in its two sizes:
 *   hero  the big box on the home page (and anywhere a page offers "try another repo"): a hidden
 *         label "GitHub repo", the button "Check repo", the hint line under it and its error
 *   bar   the small "Check another repo" box in the top bar of report pages; its error drops
 *         down in a slip under the box, and the box clears itself after a successful search
 *
 * Paste a link or type owner/name; a valid repo goes to its report page (/owner/name).
 * Each variant has its own element ids, so both can be on one page.
 * Styles: ".search" in styles/base.css (hero) and ".topsearch" in styles/shell.css (bar).
 */
import { useState } from 'preact/hooks';
import { parseRepoInput, reportPath } from '../../engine/repo';
import { navigate } from '../router';
import { Icon } from './icons';

export const INVALID_INPUT_MESSAGE = 'Enter a public GitHub repo, like owner/name or https://github.com/owner/name.';

export const EMPTY_INPUT_MESSAGE = 'Paste a GitHub repo link or type owner/name first.';

export const SEARCH_HINT = 'Public repos only. A scan takes 10 to 30 seconds the first time.';

export interface RepoSearchProps {
  variant: 'hero' | 'bar';
}

export function RepoSearch({ variant }: RepoSearchProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: Event) => {
    e.preventDefault();
    const ref = parseRepoInput(value);
    if (!ref) {
      setError(value.trim() === '' ? EMPTY_INPUT_MESSAGE : INVALID_INPUT_MESSAGE);
      return;
    }
    setError(null);
    if (variant === 'bar') setValue('');
    navigate(reportPath(ref));
  };

  const onInput = (e: { currentTarget: HTMLInputElement }) => {
    setValue(e.currentTarget.value);
    if (error) setError(null);
  };

  if (variant === 'bar') {
    return (
      <form class="topsearch" role="search" aria-label="Top bar" onSubmit={onSubmit} noValidate>
        <label class="visually-hidden" for="repo-bar">
          Check another repo
        </label>
        <input
          class="topsearch__input"
          id="repo-bar"
          name="repo"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellcheck={false}
          placeholder="Check another repo"
          value={value}
          onInput={onInput}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'repo-bar-error' : undefined}
        />
        <button class="btn btn--small" type="submit">
          Check
        </button>
        {error && (
          <p id="repo-bar-error" class="topsearch__error form-error" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </p>
        )}
      </form>
    );
  }

  return (
    <div class="search-block">
      <form class="search" role="search" aria-label="Check a repo" onSubmit={onSubmit} noValidate>
        <label class="visually-hidden" for="repo">
          GitHub repo
        </label>
        <input
          class="search__input"
          id="repo"
          name="repo"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellcheck={false}
          placeholder="owner/name or https://github.com/owner/name"
          value={value}
          onInput={onInput}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'repo-error repo-hint' : 'repo-hint'}
        />
        <button class="btn btn--large" type="submit">
          Check repo
        </button>
      </form>
      <p id="repo-hint" class="search__hint">
        {SEARCH_HINT}
      </p>
      {error && (
        <p id="repo-error" class="form-error" role="alert">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
