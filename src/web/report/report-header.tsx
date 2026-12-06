/**
 * Top of a finished report: the page head (the way back, the repo's name, when it was scanned,
 * its default branch, the link to it on GitHub, Fork/Archived tags) with the two actions
 * "Get badge" and "Share report", the badge panel that "Get badge" opens right under the head,
 * and a note when GitHub knows the repo under another name than the one asked for.
 */
import { useState } from 'preact/hooks';
import { formatRepo, reportPath, type RepoRef } from '../../engine/repo';
import type { Report } from '../../engine/types';
import { CopyButton } from '../ui/copy-button';
import { GitHubLink } from './evidence-row';
import { formatDateTime, timeAgo } from './format';
import { PageHead } from './page-head';
import { BadgePanel, reportUrl } from './share';

export interface ReportHeaderProps {
  report: Report;
  /** The repo as the visitor asked for it (route). */
  requested: RepoRef;
  /** Site origin for the share link and the badge, e.g. "https://provably.example". */
  origin: string;
}

const BADGE_PANEL_ID = 'badge-panel';

export function ReportHeader({ report, requested, origin }: ReportHeaderProps) {
  const [badgeOpen, setBadgeOpen] = useState(false);
  const r = report.repo;
  const repo: RepoRef = { owner: r.owner, name: r.name };
  const renamed = r.renamedFrom ?? (formatRepo(requested).toLowerCase() !== r.nameWithOwner.toLowerCase() ? formatRepo(requested) : null);
  const fetchedAt = report.source.fetchedAt;
  // "2 hours ago" as the page is drawn; the full date and time is the tooltip.
  const ago = timeAgo(fetchedAt, Date.now());
  return (
    <>
      <PageHead
        owner={r.owner}
        name={r.name}
        sub={
          <>
            <span>
              Scanned{' '}
              <time dateTime={fetchedAt} title={formatDateTime(fetchedAt)}>
                {ago || formatDateTime(fetchedAt)}
              </time>
            </span>
            {r.defaultBranch && (
              <span>
                Default branch <code>{r.defaultBranch}</code>
              </span>
            )}
            <GitHubLink class="link" url={r.url} label="View on GitHub" context={r.nameWithOwner} />
            {r.isFork && <span class="tag tag--mist">Fork</span>}
            {r.isArchived && <span class="tag tag--mist">Archived</span>}
          </>
        }
        actions={
          <>
            <button
              type="button"
              class="btn btn--quiet"
              aria-expanded={badgeOpen}
              aria-controls={BADGE_PANEL_ID}
              onClick={() => setBadgeOpen((open) => !open)}
            >
              Get badge
            </button>
            <CopyButton class="btn--blush" value={reportUrl(repo, origin)} label="Share report" announce="Link copied" />
          </>
        }
      />
      <BadgePanel id={BADGE_PANEL_ID} repo={repo} origin={origin} open={badgeOpen} />
      {renamed && (
        <p class="note report__renamed">
          You asked for <code>{renamed}</code>. GitHub now calls this repo <code>{r.nameWithOwner}</code>, so this
          report is for <a href={reportPath(repo)}>{r.nameWithOwner}</a>.
        </p>
      )}
    </>
  );
}
