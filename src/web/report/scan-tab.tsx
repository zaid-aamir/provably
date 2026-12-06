/**
 * About this scan tab, in this order:
 *   What was checked   the full sentences behind the two numbers in the summary card (merged pull
 *                      requests first, then commits): how many carry declared AI use, how many
 *                      the repo has, the dates covered, the tiers, and how many were found only
 *                      through SquashTrace
 *   Scan details       when the data was fetched, the commit it was fetched at, the limits, the
 *                      engine's notes, then every warning about missing or partial data
 *   By tool            the per-tool table
 */
import type { ComponentChildren } from 'preact';
import { commitUrl, isGitHubUrl } from '../../engine/github-urls';
import type { RepoRef } from '../../engine/repo';
import type { CacheStatus, Headline, Report } from '../../engine/types';
import { Icon } from '../ui/icons';
import { GitHubLink } from './evidence-row';
import {
  formatDateTime,
  formatNumber,
  headlineSentence,
  plural,
  shortSha,
  spanSentence,
  toolLabel,
  totalSentence,
  warningText,
  type HeadlineKind,
} from './format';
import { SQUASHTRACE_HELP_ID, useRevealLink } from './reveal';

export interface ScanTabProps {
  report: Report;
  /** How the Worker answered: from its saved copy, a fresh scan, or uncached (large repo). */
  cache: CacheStatus | null;
}

export function ScanTab({ report, cache }: ScanTabProps) {
  const ref: RepoRef = { owner: report.repo.owner, name: report.repo.name };
  const branch = report.repo.defaultBranch;
  const otherNotes = report.notes.filter((n) => n.kind !== 'cannot-detect');
  const { caps, hit, warnings } = report.source.limits;
  const hasWarnings = warnings.length > 0 || hit.commitsPerPr.length > 0 || hit.budget;
  return (
    <section class="aboutscan" aria-labelledby="scan-title">
      <h2 id="scan-title" class="visually-hidden">
        About this scan
      </h2>

      <h3>What was checked</h3>
      <div class="aboutscan__checked">
        <CheckedBlock kind="prs" headline={report.headline.prs} branch={branch} />
        <CheckedBlock kind="commits" headline={report.headline.commits} branch={branch} />
      </div>

      <h3>Scan details</h3>
      <ul class="panel aboutscan__facts">
        <li>
          Data fetched from GitHub on {formatDateTime(report.source.fetchedAt)}
          {cache === 'hit' && ' (a saved copy; it is refreshed when the repo changes)'}
          {cache === 'bypass' && ' (this large repo is scanned fresh each time)'}.
        </li>
        {report.source.headSha && (
          <li>
            Latest commit checked:{' '}
            <GitHubLink url={commitUrl(ref, report.source.headSha)} label={shortSha(report.source.headSha)} context="" />.
          </li>
        )}
        <li>
          Limits: up to {formatNumber(caps.commits)} latest commits and {formatNumber(caps.prs)} latest merged pull
          requests are checked.
        </li>
        {otherNotes.map((n) => (
          <li key={n.id}>
            {n.text} {n.url && isGitHubUrl(n.url) && <a href={n.url}>Source</a>}
          </li>
        ))}
      </ul>

      {hasWarnings && (
        <ul class="aboutscan__warnings" aria-label="Missing or partial data">
          {warnings.map((w) => (
            <Warning key={w}>{warningText(w)}</Warning>
          ))}
          {hit.commitsPerPr.length > 0 && (
            <Warning>
              {plural(hit.commitsPerPr.length, 'pull request')} had more than {caps.commitsPerPr} commits; only the first{' '}
              {caps.commitsPerPr} of each were checked.
            </Warning>
          )}
          {hit.budget && <Warning>The scan reached its limit of GitHub requests, so some data was not fetched.</Warning>}
        </ul>
      )}

      {report.tools.length > 0 && (
        <section class="aboutscan__tools" aria-labelledby="tools-title">
          <h3 id="tools-title">By tool</h3>
          <p class="muted">One commit or pull request can name more than one tool, so these rows can overlap.</p>
          {/* On a phone the table scrolls sideways inside this box, so the box can take focus. */}
          <div class="panel toolstable table-wrap" role="group" aria-labelledby="tools-title" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th scope="col">Tier</th>
                  <th scope="col">Commits</th>
                  <th scope="col">Merged pull requests</th>
                  <th scope="col">Config files</th>
                </tr>
              </thead>
              <tbody>
                {report.tools.map((t) => (
                  <tr key={`${t.tool}-${t.tier}`}>
                    <th scope="row">{toolLabel(t.tool)}</th>
                    <td>{t.tier}</td>
                    <td>{formatNumber(t.commits)}</td>
                    <td>{formatNumber(t.prs)}</td>
                    <td>{formatNumber(t.files)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}

/**
 * What one number in the summary card is based on, in full sentences. Only tier A/B evidence
 * counts; the sentences always say what was counted, out of how many, and over which dates.
 */
function CheckedBlock({ kind, headline, branch }: { kind: HeadlineKind; headline: Headline; branch: string | null }) {
  const revealLink = useRevealLink();
  const span = spanSentence(kind, headline);
  const id = `checked-${kind}`;
  return (
    <div class="panel aboutscan__block" role="group" aria-labelledby={id}>
      <h4 id={id}>{kind === 'prs' ? 'Merged pull requests' : 'Commits'}</h4>
      <p class="aboutscan__lead">{headlineSentence(kind, headline, branch)}</p>
      {headline.sampleSize > 0 && <p class="muted">{totalSentence(kind, headline)}</p>}
      {span && <p class="muted nums">{span}</p>}
      {headline.declared > 0 && (
        <p class="muted">
          {formatNumber(headline.byTier.A)} with a tool&apos;s own signature (tier A), {formatNumber(headline.byTier.B)}{' '}
          declared by a person only (tier B).
          {headline.viaSquashTrace > 0 && (
            <>
              {' '}
              {formatNumber(headline.viaSquashTrace)} found only through{' '}
              <a href={`#${SQUASHTRACE_HELP_ID}`} onClick={revealLink(SQUASHTRACE_HELP_ID)}>
                SquashTrace
              </a>{' '}
              (pull request data).
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** A warning about missing or partial data: a mist note with an info mark, noticeable but calm. */
function Warning({ children }: { children: ComponentChildren }) {
  return (
    <li class="note tabnote tabnote--icon">
      <Icon name="info" size={18} />
      <span>{children}</span>
    </li>
  );
}
