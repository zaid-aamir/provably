/**
 * Shown when a report could not be loaded or built: what went wrong in plain words (see
 * errors.ts), "Try again" when retrying might work, and always a way to try another repo.
 *
 * The card (class "state") is shared with the not-found page, which also uses the two small
 * pieces exported here: the drawing of the branch line running out, and the example repos.
 */
import { repoUrl } from '../../engine/github-urls';
import { formatRepo, reportPath, type RepoRef } from '../../engine/repo';
import { EXAMPLE_REPOS } from '../site';
import { RailNode } from '../ui/graph';
import { Icon, type IconName } from '../ui/icons';
import type { FriendlyError, ReportErrorCode } from './errors';

export interface ErrorStateProps {
  repo: RepoRef;
  error: FriendlyError;
  /** Technical detail (e.g. the message analyze() threw), shown folded away. */
  detail?: string;
  onRetry: () => void;
}

/** Waiting fixes these two: they get a clock, in plain colours. */
const WAIT_CODES: readonly ReportErrorCode[] = ['github_rate_limited', 'rate_limited'];

/**
 * The small sign beside the title: a clock when the answer is "wait a little", a calm "i"
 * when the repo itself is the thing to change, and a warning sign when something broke.
 */
function signFor(error: FriendlyError): { icon: IconName; tone: 'wait' | 'info' | 'alert' } {
  if (WAIT_CODES.includes(error.code)) return { icon: 'clock', tone: 'wait' };
  if (error.changeRepo) return { icon: 'info', tone: 'info' };
  return { icon: 'alert', tone: 'alert' };
}

/**
 * Decoration: the branch line with two commits on it, running out (dashed) into an empty,
 * dashed commit. In the drawing language dashed means "not on the record, or not known".
 */
export function BranchEnd() {
  return (
    <div class="state__art" aria-hidden="true">
      <span class="state__dot" />
      <span class="state__dot" />
      <span class="state__end">
        <RailNode kind="empty" />
      </span>
    </div>
  );
}

/** "Or try one of these": the example repos as chips, and the public-repos-only line. */
export function ExampleRepos() {
  return (
    <div class="state__more">
      <p class="state__more-title">Or try one of these</p>
      <ul class="state__chips">
        {EXAMPLE_REPOS.map((full) => {
          const slash = full.indexOf('/');
          const owner = full.slice(0, slash);
          const name = full.slice(slash + 1);
          return (
            <li key={full}>
              <a class="chip" href={reportPath({ owner, name })}>
                <span class="chip__owner">{owner}/</span>
                {name}
              </a>
            </li>
          );
        })}
      </ul>
      <p class="state__hint">Provably reads public repos only. It never asks you to log in.</p>
    </div>
  );
}

export function ErrorState({ repo, error, detail, onRetry }: ErrorStateProps) {
  const sign = signFor(error);
  return (
    <div class="state rise" role="alert" data-code={error.code}>
      <div class="state__main">
        <BranchEnd />
        <h2 class="state__title">
          <span class={`state__sign state__sign--${sign.tone}`}>
            <Icon name={sign.icon} size={22} />
          </span>
          {error.title}
        </h2>
        <p class="state__text">{error.message}</p>
        <div class="state__actions">
          {error.retry && (
            <button type="button" class="btn btn--large" onClick={onRetry}>
              Try again
            </button>
          )}
          {/* The main action when trying again cannot help; the quiet one beside "Try again". */}
          <a class={error.retry ? 'btn btn--quiet btn--large' : 'btn btn--large'} href="/">
            Try another repo
          </a>
          {error.code !== 'invalid_input' && (
            <a class="link" href={repoUrl(repo)} rel="noopener noreferrer">
              Open {formatRepo(repo)} on GitHub
            </a>
          )}
        </div>
        {detail && (
          <details class="state__details">
            <summary>Technical details</summary>
            <p>
              <code>{detail}</code>
            </p>
          </details>
        )}
      </div>
      <ExampleRepos />
    </div>
  );
}
