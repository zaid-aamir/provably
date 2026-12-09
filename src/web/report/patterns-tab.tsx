/**
 * Patterns tab: the commit chart, observations (commit bursts, single-drop histories, ...) and
 * tier C items (internal agents). Patterns feed the AI estimate; they never change the
 * declared-AI numbers.
 *
 * The panel's own title is for screen readers (the tab above already says "Patterns"); the
 * framing line is the first thing everyone sees.
 */
import type { Pattern, Report } from '../../engine/types';
import { CommitChart } from './chart';
import { EvidenceRow, GitHubLink } from './evidence-row';
import { formatNumber } from './format';

export function PatternsTab({ report }: { report: Report }) {
  return (
    <section class="patterns" aria-labelledby="patterns-title">
      <h2 id="patterns-title" class="visually-hidden">
        Patterns
      </h2>
      <p class="note tabnote">
        <strong>Patterns drive the AI likelihood.</strong> These are the signals the AI estimate reads, next to the proof
        above.
      </p>

      <h3>Timeline: commits over time</h3>
      <p class="muted">Markers under the bars open the commit or pull request on GitHub.</p>
      <div class="panel patterns__panel">
        <CommitChart series={report.series} markers={report.timeline ?? []} />
      </div>

      <h3>Observations</h3>
      {report.patterns.length === 0 ? (
        <p class="muted">No notable patterns.</p>
      ) : (
        <ul class="panel patterns__list">
          {report.patterns.map((p) => (
            <PatternItem key={p.id} p={p} />
          ))}
        </ul>
      )}

      <h3>Internal agents (tier C)</h3>
      {report.unverified.length === 0 ? (
        <p class="muted">None seen.</p>
      ) : (
        <>
          <p class="patterns__intro">
            Some organisations run their own AI agents under their own names. These add to the estimate and are listed
            here so you can look.
          </p>
          {/* The same list as in the Evidence tab (styled in report.css). */}
          <ol class="evidence panel">
            {report.unverified.map((e) => (
              <EvidenceRow key={e.id} e={e} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** tabIndex -1: links elsewhere in the report can move focus here (see reveal.tsx). */
function PatternItem({ p }: { p: Pattern }) {
  return (
    <li id={`pat-${p.id}`} class="pattern" tabIndex={-1}>
      <h4 class="pattern__title">{p.title}</h4>
      <p class="pattern__text">{p.description}</p>
      {p.data.length > 0 && (
        <dl class="pattern__data">
          {p.data.map((d) => (
            <div key={d.label}>
              <dt>{d.label}</dt>
              <dd class="nums">{typeof d.value === 'number' ? formatNumber(d.value) : d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul class="pattern__links">
        {p.links.map((l) => (
          <li key={l.url}>
            <GitHubLink url={l.url} label={l.label} context="" />
          </li>
        ))}
      </ul>
    </li>
  );
}
