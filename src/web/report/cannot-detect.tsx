/**
 * "What this can't detect": always on the page, outside the tabs, whatever tab is open.
 * Undeclared AI use is invisible by design, and the report must keep saying so.
 *
 * It is a mist note tucked under the summary card. To stay short, the first point is the
 * sentence everyone sees, followed by "So the real amount of AI use may be higher than shown";
 * the other points are one click away in a list.
 */
import { isGitHubUrl } from '../../engine/github-urls';
import type { Report } from '../../engine/types';
import { formatNumber } from './format';

/** Shown even if the engine's notes are missing: undeclared AI use is invisible by design. */
export const CANNOT_DETECT_TEXT = [
  'AI use that nobody declared. If a person used an AI tool and left no trailer, footer, bot account or ticked box, nothing in GitHub shows it.',
  'Work outside the commits and pull requests checked (older history, other branches, unmerged pull requests).',
  'Which lines a tool wrote, or how much a person changed afterwards.',
];

interface Point {
  key: string;
  text: string;
  /** Where the point comes from, when the engine gave a GitHub link for it. */
  url?: string;
}

function PointText({ point }: { point: Point }) {
  return (
    <>
      {point.text} {point.url && isGitHubUrl(point.url) && <a href={point.url}>Source</a>}
    </>
  );
}

export function CannotDetectNote({ report }: { report: Report }) {
  // The engine's own notes first, then the fixed sentences (all three if the engine gave none).
  const fromEngine: Point[] = report.notes
    .filter((n) => n.kind === 'cannot-detect')
    .map((n) => ({ key: n.id, text: n.text, url: n.url }));
  const fixed: Point[] = (fromEngine.length > 0 ? CANNOT_DETECT_TEXT.slice(1) : CANNOT_DETECT_TEXT).map((text) => ({
    key: text,
    text,
  }));
  const [first, ...rest] = [...fromEngine, ...fixed];
  return (
    <aside class="cant" aria-labelledby="cannot-detect-title">
      <h2 id="cannot-detect-title" class="cant__title">
        What this can&apos;t detect
      </h2>
      <div class="cant__body">
        <p class="cant__main">
          {first && <PointText point={first} />} So the real amount of AI use may be higher than shown.{' '}
          <a href="/about">How Provably works</a>.
        </p>
        {rest.length > 0 && (
          <details class="cant__more">
            <summary>
              {rest.length === 1 ? '1 more thing' : `${formatNumber(rest.length)} more things`} this can&apos;t detect
            </summary>
            <ul class="cant__list">
              {rest.map((p) => (
                <li key={p.key}>
                  <PointText point={p} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </aside>
  );
}
