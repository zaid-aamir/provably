/**
 * Top of a finished report: the link to the repo on GitHub, its default branch, Fork/Archived
 * tags, and a note when GitHub knows the repo under another name than the one asked for.
 */
import { formatRepo, reportPath, type RepoRef } from '../../engine/repo';
import type { Report } from '../../engine/types';
import { GitHubLink } from './evidence-row';

export interface ReportHeaderProps {
  report: Report;
  /** The repo as the visitor asked for it (route). */
  requested: RepoRef;
}

export function ReportHeader({ report, requested }: ReportHeaderProps) {
  const r = report.repo;
  const renamed = r.renamedFrom ?? (formatRepo(requested).toLowerCase() !== r.nameWithOwner.toLowerCase() ? formatRepo(requested) : null);
  return (
    <div class="repo-intro">
      <p>
        <GitHubLink url={r.url} label={`${r.nameWithOwner} on GitHub`} context="" />
        {r.defaultBranch && (
          <>
            {' '}
            · default branch <code>{r.defaultBranch}</code>
          </>
        )}
        {r.isFork && <span class="tag">Fork</span>}
        {r.isArchived && <span class="tag">Archived</span>}
      </p>
      {renamed && (
        <p class="info-note">
          You asked for <code>{renamed}</code>. GitHub now calls this repo <code>{r.nameWithOwner}</code>, so this
          report is for <a href={reportPath({ owner: r.owner, name: r.name })}>{r.nameWithOwner}</a>.
        </p>
      )}
    </div>
  );
}
