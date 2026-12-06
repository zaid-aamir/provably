/**
 * Share: a link to this report and the Markdown for a README badge.
 * The badge is served by the Worker (/badge/:owner/:repo, see src/worker/badge.ts) and drawn by
 * shields.io. The Worker works the number out itself; nothing here sends it a number.
 */
import { useState } from 'preact/hooks';
import { badgePath, reportPath, type RepoRef } from '../../engine/repo';

/** Markdown for the README badge (served by /badge, rendered by shields.io), linking to the report. */
export function badgeMarkdown(repo: RepoRef, origin: string): string {
  const endpoint = `${origin}${badgePath(repo)}`;
  return `[![Byline report](https://img.shields.io/endpoint?url=${encodeURIComponent(endpoint)})](${origin}${reportPath(repo)})`;
}

export function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Copied.');
    } catch {
      const el = document.getElementById(id);
      if (el instanceof HTMLInputElement) el.select();
      setStatus('Press Ctrl+C (or Cmd+C) to copy.');
    }
  };
  return (
    <div class="copy-field">
      <label for={id}>{label}</label>
      <div class="copy-row">
        <input id={id} type="text" readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" class="secondary" onClick={() => void copy()}>
          Copy <span class="visually-hidden">{label.toLowerCase()}</span>
        </button>
      </div>
      <p class="copy-status" role="status">
        {status}
      </p>
    </div>
  );
}

export interface ShareSectionProps {
  repo: RepoRef;
  /** Site origin for the links, e.g. "https://byline.example". */
  origin: string;
}

export function ShareSection({ repo, origin }: ShareSectionProps) {
  return (
    <section class="share" aria-labelledby="share-title">
      <h2 id="share-title">Share</h2>
      <CopyField id="share-link" label="Link to this report" value={`${origin}${reportPath(repo)}`} />
      <CopyField id="badge-markdown" label="README badge (Markdown)" value={badgeMarkdown(repo, origin)} />
      <p class="muted">
        The badge shows the commits number, rounded down (for example &quot;12% AI-declared&quot;), or &quot;view
        report&quot; when the repo is too big to work out on the server. It always links to this report.
      </p>
    </section>
  );
}
