/**
 * Evidence tab: every tier A/B item (the proof behind the numbers), hung on the branch line,
 * then the AI tool config files found in the repo root.
 * Tier C is not here: see patterns-tab.tsx.
 *
 * The section's own title is for screen readers (the tab above already says "Evidence" and how
 * many); the first thing everyone sees is the line that says how to read the list.
 */
import { useEffect, useState } from 'preact/hooks';
import type { Evidence, Report } from '../../engine/types';
import { RailNode } from '../ui/graph';
import { EvidenceRow, GitHubLink } from './evidence-row';
import { formatNumber, plural, toolLabel } from './format';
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
  const onMain = evidence.some((e) => !e.squashTrace);
  const squash = evidence.some((e) => e.squashTrace);
  return (
    <section aria-labelledby="evidence-title">
      <h2 id="evidence-title" class="visually-hidden">
        Evidence ({formatNumber(evidence.length)})
      </h2>
      {evidence.length === 0 ? (
        <p class="evidence__empty">
          <RailNode kind="empty" />
          <span>No declared AI use was found in the commits and pull requests checked.</span>
        </p>
      ) : (
        <>
          <p class="evidence__lead">
            {plural(evidence.length, 'item')}, newest first. Every item links to its proof on GitHub.{' '}
            <strong>Tier A</strong> is an AI tool&apos;s own signature. <strong>Tier B</strong> is a person saying AI was
            used.
          </p>
          {/* The key to the two kinds of node on the branch line. */}
          <p class="key">
            {onMain && (
              <span class="key__item">
                <span class="key__glyph">
                  <RailNode kind="main" />
                </span>
                Found on the main branch
              </span>
            )}
            {squash && (
              <span class="key__item">
                <span class="key__glyph">
                  <RailNode kind="squash" />
                </span>
                Found only in pull request data (SquashTrace)
              </span>
            )}
          </p>
          {squash && (
            <p id={SQUASHTRACE_HELP_ID} class="note evidence__help" tabIndex={-1}>
              <strong>SquashTrace</strong> items were found only in pull requests. When a pull request is squash-merged,
              GitHub can drop the AI co-author lines from the commit that lands on the main branch. Provably also reads
              each merged pull request&apos;s own commits and description to recover them.
            </p>
          )}
          {/* Rows added by "Show all" start their entrance at once, not after the first eight. */}
          <ol class="evidence panel">
            {shown.map((e, i) => (
              <EvidenceRow key={e.id} e={e} index={i < EVIDENCE_PAGE ? i : i - EVIDENCE_PAGE} />
            ))}
          </ol>
          {evidence.length > shown.length && (
            <div class="evidence__more">
              <button type="button" class="btn btn--quiet" onClick={() => setShowAll(true)}>
                Show all {formatNumber(evidence.length)} items
              </button>
              <span class="evidence__count">Showing the newest {formatNumber(shown.length)}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ConfigFilesSection({ files }: { files: Evidence[] }) {
  return (
    <section class="files" aria-labelledby="files-title">
      <h2 id="files-title" class="files__title">
        AI tool config files
      </h2>
      {files.length === 0 ? (
        <p class="files__text">
          No AI tool config files (such as CLAUDE.md, AGENTS.md or .cursor/) were found in the repo root.
        </p>
      ) : (
        <>
          <p class="files__text">
            These set up AI tools for this repo, and they raise the AI likelihood a little. Files that were added and
            later deleted, and <code>.gitignore</code> lines that keep AI tool files out of git, count the same way.
          </p>
          <ul class="files__list">
            {files.map((e) => {
              const path = e.subject.type === 'file' ? e.subject.path : e.snippet;
              const shown = e.kind === 'config-file' ? path : e.kind === 'config-ignored' ? `.gitignore: ${e.snippet}` : e.snippet;
              const link = e.kind === 'config-removed' ? 'View commit on GitHub' : 'View file on GitHub';
              return (
                <li key={e.id} id={`ev-${e.id}`} class="files__item" tabIndex={-1}>
                  <code>{shown}</code> <span class="tool">{toolLabel(e.tool)}</span>{' '}
                  <GitHubLink url={e.url} label={link} context={shown} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
