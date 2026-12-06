/**
 * One evidence item (tier A/B in the Evidence tab, tier C in the Patterns tab), and the small
 * helpers other parts of the report share: a GitHub-only link, an item's subject line and what
 * it counts towards.
 */
import { isGitHubUrl } from '../../engine/github-urls';
import type { Evidence } from '../../engine/types';
import { formatDate, KIND_LABEL, shortSha, SOURCE_LABEL, TIER_LABEL, TIER_SHORT, toolLabel } from './format';

/** A link that is only rendered when it really points at GitHub (report data is not trusted). */
export function GitHubLink({ url, label, context }: { url: string; label: string; context: string }) {
  if (!isGitHubUrl(url)) return <span class="muted">(no valid GitHub link)</span>;
  return (
    <a href={url} rel="noopener noreferrer">
      {label}
      {context && <span class="visually-hidden">: {context}</span>}
    </a>
  );
}

export function subjectText(e: Evidence): string {
  const s = e.subject;
  if (s.type === 'commit') return `Commit ${shortSha(s.sha)}: ${s.title}`;
  if (s.type === 'pr') {
    const base = `Pull request #${s.number}: ${s.title}`;
    return s.commitSha ? `${base} (commit ${shortSha(s.commitSha)})` : base;
  }
  return s.path;
}

export function countsText(e: Evidence): string {
  if (e.tier === 'C') return 'Not counted (cannot be verified)';
  const c = e.counts.commit !== null;
  const p = e.counts.pr !== null;
  if (c && p) return 'Counted in both numbers';
  if (c) return 'Counted in the commits number';
  if (p) return 'Counted in the pull requests number';
  return 'Not counted: outside the commits and pull requests checked';
}

/** tabIndex -1: links elsewhere in the report can move focus here (see reveal.tsx). */
export function EvidenceRow({ e }: { e: Evidence }) {
  const subject = subjectText(e);
  return (
    <li id={`ev-${e.id}`} class={`evidence tier-${e.tier}`} tabIndex={-1}>
      <p class="ev-head">
        <span class={`tier-badge tier-badge-${e.tier}`} title={TIER_LABEL[e.tier]}>
          {TIER_SHORT[e.tier]}
        </span>{' '}
        <strong>{toolLabel(e.tool)}</strong> · {KIND_LABEL[e.kind]}
        {e.squashTrace && <span class="tag tag-squash">SquashTrace</span>}
      </p>
      <p class="ev-subject">{subject}</p>
      <p>
        <code class="ev-snippet">{e.snippet}</code>
      </p>
      <p class="ev-meta">
        {SOURCE_LABEL[e.source]}
        {e.date && (
          <>
            {' '}
            · <time dateTime={e.date}>{formatDate(e.date)}</time>
          </>
        )}{' '}
        · {countsText(e)}
      </p>
      {e.squashTrace && (
        <p class="ev-squash">
          Found only in pull request data. The commits this pull request put on the default branch carry no AI
          declaration of their own (for example, a squash merge dropped it), so a plain history scan would miss it.
        </p>
      )}
      <p>
        <GitHubLink url={e.url} label="View on GitHub" context={subject} />
      </p>
    </li>
  );
}
