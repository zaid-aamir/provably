/**
 * Commits over time as an inline SVG bar chart (no chart library; CSP is self-only).
 * Colours come from CSS classes (no inline styles). A text summary and a data table are the
 * text alternative.
 */
import type { CommitSeries, SeriesBucket } from '../../engine/types';
import { formatDate, plural } from './format';

const W = 640;
const H = 220;
const M = { top: 14, right: 8, bottom: 30, left: 40 };

const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function bucketLabel(interval: CommitSeries['interval'], start: string): string {
  if (interval === 'month') {
    const d = new Date(`${start}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? start : monthFmt.format(d);
  }
  return interval === 'week' ? `Week of ${formatDate(start)}` : formatDate(start);
}

function bucketTitle(interval: CommitSeries['interval'], b: SeriesBucket): string {
  return `${bucketLabel(interval, b.start)}: ${plural(b.total, 'commit')}, ${b.declared} with declared AI use`;
}

/** Index of the first bucket that has PR data (prCoverage "since"), or 0. */
function firstCoveredIndex(series: CommitSeries): number {
  if (series.prCoverage.kind !== 'since') return 0;
  const from = series.prCoverage.createdFrom.slice(0, 10);
  const i = series.buckets.findIndex((b) => b.start >= from);
  return i === -1 ? series.buckets.length : i;
}

export function chartSummary(series: CommitSeries): string {
  const b = series.buckets;
  if (b.length === 0) return 'No commits to show.';
  const total = b.reduce((s, x) => s + x.total, 0);
  const declared = b.reduce((s, x) => s + x.declared, 0);
  const busiest = b.reduce((best, x) => (x.total > best.total ? x : best), b[0] as SeriesBucket);
  const first = b[0] as SeriesBucket;
  const last = b[b.length - 1] as SeriesBucket;
  const per = series.interval === 'day' ? 'day' : series.interval === 'week' ? 'week' : 'month';
  return (
    `${plural(total, 'commit')} checked, grouped by ${per}, from ${bucketLabel(series.interval, first.start)} ` +
    `to ${bucketLabel(series.interval, last.start)}. ${declared} of them carry declared AI use. ` +
    `Busiest ${per}: ${bucketLabel(series.interval, busiest.start)} with ${plural(busiest.total, 'commit')}.`
  );
}

export function CommitChart({ series }: { series: CommitSeries }) {
  const buckets = series.buckets;
  if (buckets.length === 0) {
    return <p class="muted">No commits to chart.</p>;
  }

  const pw = W - M.left - M.right;
  const ph = H - M.top - M.bottom;
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const slot = pw / buckets.length;
  const barW = Math.max(1, slot * 0.78);
  const y = (v: number) => M.top + ph - (v / max) * ph;
  const covered = firstCoveredIndex(series);
  const first = buckets[0] as SeriesBucket;
  const last = buckets[buckets.length - 1] as SeriesBucket;

  return (
    <figure class="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby="chart-title chart-desc"
        preserveAspectRatio="xMidYMid meet"
      >
        <title id="chart-title">Commits over time</title>
        <desc id="chart-desc">{chartSummary(series)}</desc>

        {covered > 0 && (
          <g class="chart-nodata-region">
            <rect class="chart-nodata" x={M.left} y={M.top} width={covered * slot} height={ph} />
            <text class="chart-label" x={M.left + 4} y={M.top + 12}>
              no pull request data
            </text>
          </g>
        )}

        <line class="chart-axis" x1={M.left} x2={W - M.right} y1={M.top + ph} y2={M.top + ph} />
        <text class="chart-label" x={M.left - 6} y={M.top + 4} text-anchor="end">
          {max}
        </text>
        <text class="chart-label" x={M.left - 6} y={M.top + ph} text-anchor="end">
          0
        </text>

        {buckets.map((b, i) => {
          const x = M.left + i * slot + (slot - barW) / 2;
          return (
            <g key={b.start}>
              <title>{bucketTitle(series.interval, b)}</title>
              {b.total > 0 && (
                <rect class="chart-total" x={x} y={y(b.total)} width={barW} height={M.top + ph - y(b.total)} />
              )}
              {b.declared > 0 && (
                <rect
                  class="chart-declared"
                  x={x}
                  y={y(b.declared)}
                  width={barW}
                  height={M.top + ph - y(b.declared)}
                />
              )}
            </g>
          );
        })}

        <text class="chart-label" x={M.left} y={H - 8}>
          {bucketLabel(series.interval, first.start)}
        </text>
        {buckets.length > 1 && (
          <text class="chart-label" x={W - M.right} y={H - 8} text-anchor="end">
            {bucketLabel(series.interval, last.start)}
          </text>
        )}
      </svg>

      <figcaption>
        <ul class="chart-legend">
          <li>
            <span class="swatch swatch-declared" aria-hidden="true" /> Commits with declared AI use
          </li>
          <li>
            <span class="swatch swatch-total" aria-hidden="true" /> No declaration found (not proof of anything)
          </li>
          {covered > 0 && (
            <li>
              <span class="swatch swatch-nodata" aria-hidden="true" /> No pull request data for this period, so
              squash-merged work there could not be credited
            </li>
          )}
        </ul>
        {series.prCoverage.kind === 'none' && (
          <p class="muted">
            The pull request list could not be fetched, so squash-merged work could not be credited anywhere on this
            chart.
          </p>
        )}
        <details class="chart-table">
          <summary>Show the chart as a table</summary>
          <table>
            <caption class="visually-hidden">Commits over time</caption>
            <thead>
              <tr>
                <th scope="col">{series.interval === 'month' ? 'Month' : series.interval === 'week' ? 'Week' : 'Day'}</th>
                <th scope="col">Commits</th>
                <th scope="col">With declared AI use</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.start}>
                  <th scope="row">{bucketLabel(series.interval, b.start)}</th>
                  <td>{b.total}</td>
                  <td>{b.declared}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </figcaption>
    </figure>
  );
}
