/**
 * About this scan tab: when the data was fetched, the commit it was fetched at, the limits,
 * every warning about missing or partial data, and the per-tool breakdown table.
 */
import { commitUrl, isGitHubUrl } from '../../engine/github-urls';
import type { RepoRef } from '../../engine/repo';
import type { CacheStatus, Report } from '../../engine/types';
import { GitHubLink } from './evidence-row';
import { formatDateTime, formatNumber, plural, shortSha, toolLabel, warningText } from './format';

export interface ScanTabProps {
  report: Report;
  /** How the Worker answered: from its saved copy, a fresh scan, or uncached (large repo). */
  cache: CacheStatus | null;
}

export function ScanTab({ report, cache }: ScanTabProps) {
  const ref: RepoRef = { owner: report.repo.owner, name: report.repo.name };
  const otherNotes = report.notes.filter((n) => n.kind !== 'cannot-detect');
  const warnings = report.source.limits.warnings;
  return (
    <>
      <section aria-labelledby="scan-title">
        <h2 id="scan-title">About this scan</h2>
        <ul class="scan-notes">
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
            Limits: up to {formatNumber(report.source.limits.caps.commits)} latest commits and{' '}
            {formatNumber(report.source.limits.caps.prs)} latest merged pull requests are checked.
          </li>
          {otherNotes.map((n) => (
            <li key={n.id}>
              {n.text} {n.url && isGitHubUrl(n.url) && <a href={n.url}>Source</a>}
            </li>
          ))}
          {warnings.map((w) => (
            <li key={w} class="warning-note">
              {warningText(w)}
            </li>
          ))}
          {report.source.limits.hit.commitsPerPr.length > 0 && (
            <li class="warning-note">
              {plural(report.source.limits.hit.commitsPerPr.length, 'pull request')} had more than{' '}
              {report.source.limits.caps.commitsPerPr} commits; only the first {report.source.limits.caps.commitsPerPr}{' '}
              of each were checked.
            </li>
          )}
          {report.source.limits.hit.budget && (
            <li class="warning-note">The scan reached its limit of GitHub requests, so some data was not fetched.</li>
          )}
        </ul>
      </section>

      {report.tools.length > 0 && (
        <section aria-labelledby="tools-title">
          <h2 id="tools-title">By tool</h2>
          <p class="muted">One commit or pull request can name more than one tool, so these rows can overlap.</p>
          <div class="table-wrap">
            <table class="tools">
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
    </>
  );
}
