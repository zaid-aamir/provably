import { formatRepo, type RepoRef } from '../../engine/repo';
import { repoUrl } from '../../engine/github-urls';

/** Placeholder report page. The report lane fetches /api/scan and renders analyze(scan). */
export function ReportPage({ repo }: { repo: RepoRef }) {
  return (
    <section>
      <h1>{formatRepo(repo)}</h1>
      <p>
        Report coming soon for <a href={repoUrl(repo)}>{formatRepo(repo)} on GitHub</a>.
      </p>
    </section>
  );
}
