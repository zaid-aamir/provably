/**
 * Shown when a report could not be loaded or built: what went wrong in plain words (see
 * errors.ts), "Try again" when retrying might work, and always a way to try another repo.
 */
import { repoUrl } from '../../engine/github-urls';
import { formatRepo, type RepoRef } from '../../engine/repo';
import type { FriendlyError } from './errors';

export interface ErrorStateProps {
  repo: RepoRef;
  error: FriendlyError;
  /** Technical detail (e.g. the message analyze() threw), shown folded away. */
  detail?: string;
  onRetry: () => void;
}

export function ErrorState({ repo, error, detail, onRetry }: ErrorStateProps) {
  return (
    <div class="error-panel" role="alert" data-code={error.code}>
      <h2>{error.title}</h2>
      <p>{error.message}</p>
      <div class="error-actions">
        {error.retry && (
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        )}
        <a class="button secondary" href="/">
          Try another repo
        </a>
        {error.code !== 'invalid_input' && (
          <a href={repoUrl(repo)} rel="noopener noreferrer">
            Open {formatRepo(repo)} on GitHub
          </a>
        )}
      </div>
      {detail && (
        <details>
          <summary>Technical details</summary>
          <p>
            <code>{detail}</code>
          </p>
        </details>
      )}
    </div>
  );
}
