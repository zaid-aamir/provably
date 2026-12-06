/**
 * The badge panel: the Markdown for a README badge and a link to this report, each in a field
 * that can be copied with one click or by hand. "Get badge" in the page head opens it
 * (report-header.tsx); it sits right under the head, not in a pop-up.
 * The badge is served by the Worker (/badge/:owner/:repo, see src/worker/badge.ts) and drawn by
 * shields.io. The Worker works the number out itself; nothing here sends it a number.
 */
import { useRef } from 'preact/hooks';
import { badgePath, reportPath, type RepoRef } from '../../engine/repo';
import { CopyButton } from '../ui/copy-button';

/** Markdown for the README badge (served by /badge, rendered by shields.io), linking to the report. */
export function badgeMarkdown(repo: RepoRef, origin: string): string {
  const endpoint = `${origin}${badgePath(repo)}`;
  return `[![Provably report](https://img.shields.io/endpoint?url=${encodeURIComponent(endpoint)})](${origin}${reportPath(repo)})`;
}

/** The address of a repo's report on this site, e.g. "https://provably.example/owner/name". */
export function reportUrl(repo: RepoRef, origin: string): string {
  return `${origin}${reportPath(repo)}`;
}

/** The browser would not copy: put the text under the visitor's fingers, ready for Ctrl+C. */
function selectField(field: HTMLInputElement | null): void {
  if (!field) return;
  field.focus();
  field.select();
}

interface CopyFieldProps {
  id: string;
  label: string;
  value: string;
  /** The copy button's label, e.g. "Copy Markdown". */
  copyLabel: string;
  /** What screen readers hear after a copy. */
  announce: string;
  /** Extra classes for the copy button. */
  buttonClass?: string;
}

/** A labelled read-only field with its copy button. The text selects itself when the field is focused. */
function CopyField({ id, label, value, copyLabel, announce, buttonClass }: CopyFieldProps) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div class="badge__field">
      <label class="badge__label" for={id}>
        {label}
      </label>
      <div class="badge__row">
        <input
          id={id}
          ref={field}
          class="field badge__input"
          type="text"
          readOnly
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
        <CopyButton
          class={buttonClass}
          value={value}
          label={copyLabel}
          announce={announce}
          onCopyFail={() => selectField(field.current)}
        />
      </div>
    </div>
  );
}

export interface BadgePanelProps {
  /** Element id: the "Get badge" button points at it with aria-controls. */
  id: string;
  repo: RepoRef;
  /** Site origin for the links, e.g. "https://provably.example". */
  origin: string;
  open: boolean;
}

/** Always in the page (so the button's aria-controls is true), hidden until "Get badge" opens it. */
export function BadgePanel({ id, repo, origin, open }: BadgePanelProps) {
  return (
    <section id={id} class="badge panel" aria-labelledby="badge-title" hidden={!open}>
      <h2 id="badge-title" class="badge__title">
        Add a badge to your README
      </h2>
      <p class="badge__text">
        The badge shows the commits number, rounded down (for example &quot;12% AI-declared&quot;), or &quot;view
        report&quot; when the repo is too big to work out on the server. It always links to this report.
      </p>
      <div class="badge__fields">
        <CopyField
          id="badge-markdown"
          label="README badge (Markdown)"
          value={badgeMarkdown(repo, origin)}
          copyLabel="Copy Markdown"
          announce="Markdown copied"
        />
        <CopyField
          id="share-link"
          label="Link to this report"
          value={reportUrl(repo, origin)}
          copyLabel="Copy link"
          announce="Link copied"
          buttonClass="btn--quiet"
        />
      </div>
    </section>
  );
}
