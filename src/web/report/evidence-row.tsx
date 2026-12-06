/**
 * One evidence item (tier A/B in the Evidence tab, tier C in the Patterns tab), and the small
 * helpers other parts of the report share: a GitHub-only link, an item's subject line and what
 * it counts towards.
 *
 * A row hangs on the branch line by its node (docs/design.md, the drawing language):
 *   solid dot                  found on the main branch
 *   hollow ring + side branch  found only in pull request data (SquashTrace)
 *   dashed ring                tier C: an internal agent (adds to the estimate, not to the %)
 * The line itself is drawn by the list (".evidence" in styles/report.css).
 */
import { isGitHubUrl } from '../../engine/github-urls';
import type { Evidence } from '../../engine/types';
import { RailNode, type RailNodeKind } from '../ui/graph';
import { stagger } from '../ui/motion';
import { formatDate, KIND_LABEL, shortSha, SOURCE_LABEL, TIER_LABEL, toolLabel } from './format';

export interface GitHubLinkProps {
  url: string;
  label: string;
  /** Read out after the label, so that a list of "View on GitHub" links can be told apart. */
  context: string;
  /** Extra classes for the link, e.g. "link". */
  class?: string;
}

/** A link that is only rendered when it really points at GitHub (report data is not trusted). */
export function GitHubLink({ url, label, context, class: className }: GitHubLinkProps) {
  if (!isGitHubUrl(url)) return <span class="muted">(no valid GitHub link)</span>;
  return (
    <a class={className} href={url} rel="noopener noreferrer">
      {label}
      {context && <span class="visually-hidden">: {context}</span>}
    </a>
  );
}

/** An item's subject in two parts: what it is ("Pull request #12:") and its title. */
function subjectParts(e: Evidence): { ref: string; title: string } {
  const s = e.subject;
  if (s.type === 'commit') return { ref: `Commit ${shortSha(s.sha)}:`, title: s.title };
  if (s.type === 'pr') {
    return {
      ref: `Pull request #${s.number}:`,
      title: s.commitSha ? `${s.title} (commit ${shortSha(s.commitSha)})` : s.title,
    };
  }
  return { ref: '', title: s.path };
}

export function subjectText(e: Evidence): string {
  const { ref, title } = subjectParts(e);
  return ref ? `${ref} ${title}` : title;
}

export function countsText(e: Evidence): string {
  if (e.tier === 'C') return 'Internal agent: adds to the estimate';
  const c = e.counts.commit !== null;
  const p = e.counts.pr !== null;
  if (c && p) return 'Counted in both numbers';
  if (c) return 'Counted in the commits number';
  if (p) return 'Counted in the pull requests number';
  return 'Outside the commits and pull requests checked';
}

function nodeKind(e: Evidence): RailNodeKind {
  if (e.tier === 'C') return 'empty';
  return e.squashTrace ? 'squash' : 'main';
}

export interface EvidenceRowProps {
  e: Evidence;
  /** Position in a staggered entrance (rows slide in from the line, one after the other). */
  index?: number;
}

/** tabIndex -1: links elsewhere in the report can move focus here (see reveal.tsx). */
export function EvidenceRow({ e, index = 0 }: EvidenceRowProps) {
  const { ref, title } = subjectParts(e);
  return (
    <li id={`ev-${e.id}`} class="ev row-in" style={stagger(index)} tabIndex={-1}>
      <span class="ev__node">
        <RailNode kind={nodeKind(e)} />
      </span>
      <div class="ev__body">
        <p class="ev__what">
          <span class="tool">{toolLabel(e.tool)}</span> <span class="ev__kind">{KIND_LABEL[e.kind]}</span>{' '}
          {e.squashTrace && (
            <span class="tag tag--mist">
              <RailNode kind="squash" />
              SquashTrace
            </span>
          )}
        </p>
        <p class="ev__title">
          {ref && (
            <>
              <strong class="ev__ref">{ref}</strong>{' '}
            </>
          )}
          {title}
        </p>
        <blockquote class="ev__proof">“{e.snippet}”</blockquote>
        <p class="ev__source">
          {SOURCE_LABEL[e.source]}. {countsText(e)}. <span class="ev__tier">{TIER_LABEL[e.tier]}.</span>
        </p>
        {e.squashTrace && (
          <p class="ev__trace">
            Found only in pull request data. The commits this pull request put on the default branch carry no AI
            declaration of their own (for example, a squash merge dropped it), so a plain history scan would miss it.
          </p>
        )}
      </div>
      <p class="ev__when nums">{e.date && <time dateTime={e.date}>{formatDate(e.date)}</time>}</p>
      <p class="ev__go">
        <GitHubLink class="link" url={e.url} label="View on GitHub" context={subjectText(e)} />
      </p>
    </li>
  );
}
