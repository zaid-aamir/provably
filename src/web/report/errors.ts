/**
 * Friendly text for everything that can go wrong while loading a report: every ApiErrorCode
 * the Worker can send, plus failures that happen in the browser (no network, a body we cannot
 * read, analyze() throwing). Plain language, no blame, and a next step where there is one.
 */
import { API_ERROR_STATUS, type ApiError, type ApiErrorCode } from '../../engine/types';

/** Failures that never come from the Worker's JSON body. */
export type ClientErrorCode =
  /** fetch() itself failed: offline, DNS, connection reset. */
  | 'network'
  /** The Worker answered, but not with JSON we understand (e.g. an HTML error page). */
  | 'bad_response'
  /** analyze() threw on the scan (engine bug or unsupported scan version). */
  | 'analysis_failed';

export type ReportErrorCode = ApiErrorCode | ClientErrorCode;

export interface FriendlyError {
  code: ReportErrorCode;
  title: string;
  message: string;
  /** Show a "Try again" button: retrying might work. */
  retry: boolean;
  /** Show a link back to the home form: the input itself is the problem. */
  changeRepo: boolean;
}

export const ALL_API_ERROR_CODES = Object.keys(API_ERROR_STATUS) as ApiErrorCode[];

/** "about 5 minutes", "about 30 seconds", "a moment". */
export function waitText(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return 'a few minutes';
  if (seconds < 60) {
    const s = Math.max(1, Math.ceil(seconds));
    return `about ${s} second${s === 1 ? '' : 's'}`;
  }
  const m = Math.ceil(seconds / 60);
  if (m < 120) return `about ${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.ceil(m / 60);
  return `about ${h} hours`;
}

/**
 * Text for one error code. `repo` is the "owner/name" the visitor asked for.
 * Unknown codes (a newer Worker) fall back on the HTTP status, then a generic message.
 */
export function friendlyError(
  code: string,
  repo: string,
  opts: { retryAfterSeconds?: number; status?: number } = {},
): FriendlyError {
  const wait = waitText(opts.retryAfterSeconds);
  const make = (
    c: ReportErrorCode,
    title: string,
    message: string,
    flags: { retry?: boolean; changeRepo?: boolean } = {},
  ): FriendlyError => ({ code: c, title, message, retry: flags.retry ?? false, changeRepo: flags.changeRepo ?? false });

  switch (code as ReportErrorCode) {
    case 'invalid_input':
      return make(
        'invalid_input',
        'That is not a GitHub repo name',
        'Use owner/name or a github.com link, for example facebook/react.',
        { changeRepo: true },
      );
    case 'not_found_or_private':
      return make(
        'not_found_or_private',
        'Repo not found, or it is private',
        `GitHub has no public repo called ${repo}. Check the spelling. If the repo is private, Provably can't see it: it only reports on public repos.`,
        { changeRepo: true },
      );
    case 'empty_repo':
      return make(
        'empty_repo',
        'This repo has no commits yet',
        `${repo} exists but is empty, so there is nothing to report. Come back after the first commit.`,
        { changeRepo: true },
      );
    case 'github_rate_limited':
      return make(
        'github_rate_limited',
        'Provably has used up its GitHub allowance for now',
        `GitHub limits how many requests Provably can make each hour, and that limit has been reached. Please try again in ${wait}.`,
        { retry: true },
      );
    case 'rate_limited':
      return make(
        'rate_limited',
        'Too many scans in a short time',
        `To keep Provably free for everyone, each visitor can only start a few scans at a time. Please try again in ${wait}.`,
        { retry: true },
      );
    case 'token_low':
      return make(
        'token_low',
        'Deeper scans are paused for now',
        "Provably's GitHub allowance is running low, so deeper scans wait until it refills. Standard scans still work: switch Scan settings to Standard and try again.",
        { retry: true },
      );
    case 'upstream_error':
      return make(
        'upstream_error',
        'GitHub sent an answer Provably could not use',
        'This is usually temporary. Please try again in a minute.',
        { retry: true },
      );
    case 'upstream_timeout':
      return make(
        'upstream_timeout',
        'GitHub took too long to answer',
        'Very large repos sometimes time out. Trying again often works, because GitHub keeps part of the work ready.',
        { retry: true },
      );
    case 'server_not_configured':
      return make(
        'server_not_configured',
        'This Provably site is not set up yet',
        'The site owner still needs to give Provably a GitHub token (see docs/OWNER-SETUP.md). Nothing is wrong with the repo you entered.',
      );
    case 'unknown_route':
      return make(
        'unknown_route',
        'Scanning is not available here',
        'This copy of Provably does not have the scan service it needs. Please try again later.',
      );
    case 'method_not_allowed':
      return make(
        'method_not_allowed',
        'Scanning is not available here',
        'The scan service refused the request. Please reload the page and try again.',
        { retry: true },
      );
    case 'not_implemented':
      return make(
        'not_implemented',
        'Scanning is not switched on yet',
        'This copy of Provably is still being built: the scan service is not ready. Please try again later.',
      );
    case 'internal_error':
      return make(
        'internal_error',
        'Something went wrong on our side',
        'Provably hit a problem while scanning. It is not your fault. Please try again in a minute.',
        { retry: true },
      );
    case 'network':
      return make(
        'network',
        'Could not reach Provably',
        'Your browser could not connect. Check your internet connection and try again.',
        { retry: true },
      );
    case 'bad_response':
      return make(
        'bad_response',
        'Provably got an answer it could not read',
        'The scan service sent something unexpected. Please try again in a minute.',
        { retry: true },
      );
    case 'analysis_failed':
      return make(
        'analysis_failed',
        'Provably could not build the report',
        'The repo data arrived, but the report could not be worked out from it. This is a bug in Provably, not a problem with the repo. Please try again later.',
        { retry: true },
      );
  }

  // A code this version does not know: fall back on the HTTP status.
  const status = opts.status ?? 0;
  if (status === 404) return friendlyError('not_found_or_private', repo);
  if (status === 429) return friendlyError('rate_limited', repo, opts);
  if (status === 504) return friendlyError('upstream_timeout', repo);
  if (status >= 500) return friendlyError('internal_error', repo);
  return friendlyError('bad_response', repo);
}

/** Narrow an unknown JSON body to ApiError. */
export function isApiError(body: unknown): body is ApiError {
  if (typeof body !== 'object' || body === null) return false;
  const err = (body as { error?: unknown }).error;
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}
