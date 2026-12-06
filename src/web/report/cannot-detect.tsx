/**
 * "What this can't detect": always on the page, outside the tabs, whatever tab is open.
 * Undeclared AI use is invisible by design, and the report must keep saying so.
 */
import { isGitHubUrl } from '../../engine/github-urls';
import type { Report } from '../../engine/types';

/** Shown even if the engine's notes are missing: undeclared AI use is invisible by design. */
export const CANNOT_DETECT_TEXT = [
  'AI use that nobody declared. If a person used an AI tool and left no trailer, footer, bot account or ticked box, nothing in GitHub shows it.',
  'Work outside the commits and pull requests checked (older history, other branches, unmerged pull requests).',
  'Which lines a tool wrote, or how much a person changed afterwards.',
];

export function CannotDetectNote({ report }: { report: Report }) {
  const cannotDetect = report.notes.filter((n) => n.kind === 'cannot-detect');
  return (
    <aside class="cannot-detect" aria-labelledby="cannot-detect-title">
      <h2 id="cannot-detect-title">What this can&apos;t detect</h2>
      <ul>
        {cannotDetect.map((n) => (
          <li key={n.id}>
            {n.text} {n.url && isGitHubUrl(n.url) && <a href={n.url}>Source</a>}
          </li>
        ))}
        {(cannotDetect.length > 0 ? CANNOT_DETECT_TEXT.slice(1) : CANNOT_DETECT_TEXT).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p>
        So the real amount of AI use may be higher than shown. <a href="/about">How Byline works</a>.
      </p>
    </aside>
  );
}
