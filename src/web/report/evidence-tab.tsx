/**
 * Evidence tab: every tier A/B item (the proof behind the numbers), then the AI tool config
 * files found in the repo root (shown, never counted). Tier C is not here: see patterns-tab.tsx.
 */
import { useEffect, useState } from 'preact/hooks';
import type { Evidence, Report } from '../../engine/types';
import { EvidenceRow, GitHubLink } from './evidence-row';
import { formatNumber, toolLabel } from './format';
import { SQUASHTRACE_HELP_ID, useReveal } from './reveal';

/** How many evidence items are shown before "Show all". */
export const EVIDENCE_PAGE = 8;

export function EvidenceTab({ report }: { report: Report }) {
  return (
    <>
      <EvidenceSection evidence={report.evidence} />
      <ConfigFilesSection files={report.repoEvidence} />
    </>
  );
}

function EvidenceSection({ evidence }: { evidence: Evidence[] }) {
  const { target } = useReveal();
  const [showAll, setShowAll] = useState(false);
  // A link elsewhere may point at an item past the first page: render it now (so it can be
  // scrolled to straight after this render), and keep the list open from then on.
  const targetBeyondPage = target !== null && evidence.findIndex((e) => `ev-${e.id}` === target.id) >= EVIDENCE_PAGE;
  useEffect(() => {
    if (targetBeyondPage) setShowAll(true);
  }, [targetBeyondPage]);
  const shown = showAll || targetBeyondPage ? evidence : evidence.slice(0, EVIDENCE_PAGE);
  const squash = evidence.some((e) => e.squashTrace);
  return (
    <section aria-labelledby="evidence-title">
      <h2 id="evidence-title">Evidence ({formatNumber(evidence.length)})</h2>
      <p>
        Every item links to its proof on GitHub. <strong>Tier A</strong> is an AI tool&apos;s own signature (a co-author
        line, a bot account, a &quot;Generated with&quot; footer, an agent session link). <strong>Tier B</strong> is a
        person saying AI was used (for example a ticked box in a pull request).
      </p>
      {squash && (
        <p id={SQUASHTRACE_HELP_ID} class="info-note" tabIndex={-1}>
          <strong>SquashTrace</strong> items were found only in pull requests. When a pull request is squash-merged,
          GitHub can drop the AI co-author lines from the commit that lands on the main branch. Byline also reads each
          merged pull request&apos;s own commits and description to recover them.
        </p>
      )}
      {evidence.length === 0 ? (
        <p class="muted">No declared AI use was found in the commits and pull requests checked.</p>
      ) : (
        <>
          <ol class="evidence-list">
            {shown.map((e) => (
              <EvidenceRow key={e.id} e={e} />
            ))}
          </ol>
          {evidence.length > shown.length && (
            <button type="button" class="secondary" onClick={() => setShowAll(true)}>
              Show all {formatNumber(evidence.length)} items
            </button>
          )}
        </>
      )}
    </section>
  );
}

function ConfigFilesSection({ files }: { files: Evidence[] }) {
  return (
    <section aria-labelledby="files-title">
      <h2 id="files-title">AI tool config files (shown, not counted)</h2>
      {files.length === 0 ? (
        <p class="muted">No AI tool config files (such as CLAUDE.md, AGENTS.md or .cursor/) were found in the repo root.</p>
      ) : (
        <>
          <p>
            These files set up AI tools for this repo. They show the project is prepared for AI tools, but they
            don&apos;t say which commits used them, so they never change a number.
          </p>
          <ul class="file-list">
            {files.map((e) => (
              <li key={e.id} id={`ev-${e.id}`} tabIndex={-1}>
                <code>{e.subject.type === 'file' ? e.subject.path : e.snippet}</code> · {toolLabel(e.tool)} ·{' '}
                <GitHubLink url={e.url} label="View file on GitHub" context={e.subject.type === 'file' ? e.subject.path : e.snippet} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
