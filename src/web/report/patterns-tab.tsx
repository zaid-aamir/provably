/**
 * Patterns tab: observations that can look AI-like but are not proof (the commit chart, commit
 * bursts, single-drop histories) and tier C items (unverified internal agents).
 * Nothing here ever changes the numbers in the summary.
 */
import type { Pattern, Report } from '../../engine/types';
import { CommitChart } from './chart';
import { EvidenceRow, GitHubLink } from './evidence-row';
import { formatNumber } from './format';

export function PatternsTab({ report }: { report: Report }) {
  return (
    <section class="patterns" aria-labelledby="patterns-title">
      <h2 id="patterns-title">Patterns (not counted)</h2>
      <p>
        These are observations that can look AI-like but are <strong>not proof</strong>. Each has ordinary
        explanations too. They never change the numbers above.
      </p>

      <h3>Commits over time</h3>
      <CommitChart series={report.series} />

      <h3>Observations</h3>
      {report.patterns.length === 0 ? (
        <p class="muted">No notable patterns.</p>
      ) : (
        <ul class="pattern-list">
          {report.patterns.map((p) => (
            <PatternItem key={p.id} p={p} />
          ))}
        </ul>
      )}

      <h3>Possible internal agents (tier C, unverified)</h3>
      {report.unverified.length === 0 ? (
        <p class="muted">None seen.</p>
      ) : (
        <>
          <p>
            Some organisations run their own AI agents under names that can&apos;t be checked from outside. These are
            listed so you can look, but they are never counted.
          </p>
          <ol class="evidence-list">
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
      <h4>{p.title}</h4>
      <p>{p.description}</p>
      {p.data.length > 0 && (
        <dl class="pattern-data">
          {p.data.map((d) => (
            <div key={d.label}>
              <dt>{d.label}</dt>
              <dd>{typeof d.value === 'number' ? formatNumber(d.value) : d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul class="pattern-links">
        {p.links.map((l) => (
          <li key={l.url}>
            <GitHubLink url={l.url} label={l.label} context="" />
          </li>
        ))}
      </ul>
    </li>
  );
}
