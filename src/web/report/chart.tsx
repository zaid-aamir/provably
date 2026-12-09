/**
 * Commits over time as an inline SVG bar chart (no chart library; CSP is self-only).
 *
 * Drawn in the site's drawing language (docs/design.md): every bar has a slate outline, the part
 * with declared AI use is blush ("a credit was found"), and the period with no pull request data
 * is a dashed area ("not known"). Colours and strokes come from CSS classes only
 * (styles/report-tabs.css): no inline styles, no colour attributes.
 *
 * The SVG holds only the shapes and stretches to its box (preserveAspectRatio "none"), so the
 * bars use the full width on a desktop and stay readable on a phone. The numbers and dates
 * around it are ordinary text, which keeps its size. They are aria-hidden: the SVG's title and
 * description, the legend and the data table are the text alternative.
 *
 * The bars grow from the baseline one after another. That is a CSS animation, so it starts when
 * the Patterns tab is shown (a hidden panel is display: none) and needs no script.
 */
import type { MarkerKind, TimelineMarker } from '../../engine/timeline';
import type { CommitSeries, SeriesBucket } from '../../engine/types';
import { stagger } from '../ui/motion';
import { formatDate, plural } from './format';

/* The drawing's own units. Only the proportions matter: the SVG stretches to its box. */
const W = 600;
const H = 200;
/** The band above the tallest bar, where the "no pull request data" label sits (12% of the
 *  height: keep in step with --chart-head in report-tabs.css). */
const HEAD = 24;
/** The baseline, one unit above the bottom edge so its stroke is not cut off. */
const BASE = H - 1;
/** How much of its slot a bar fills. */
const BAR_FILL = 0.7;

/** The bars start 60ms apart (report-tabs.css), in at most this many steps. */
export const BAR_STEPS = 12;
/** From this many bars on, the chart may be wider than a phone and scroll sideways by itself. */
const SCROLLS_FROM = 40;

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

function perWord(interval: CommitSeries['interval']): 'day' | 'week' | 'month' {
  return interval === 'day' ? 'day' : interval === 'week' ? 'week' : 'month';
}

/** Index of the first bucket that has PR data (prCoverage "since"), or 0. */
function firstCoveredIndex(series: CommitSeries): number {
  if (series.prCoverage.kind !== 'since') return 0;
  const from = series.prCoverage.createdFrom.slice(0, 10);
  const i = series.buckets.findIndex((b) => b.start >= from);
  return i === -1 ? series.buckets.length : i;
}

/**
 * Which step of the entrance bar `index` of `count` starts on (0 = at once). A short chart gives
 * every bar its own step; a long one spreads its bars over the same BAR_STEPS steps, left to
 * right, so the last bar never waits longer.
 */
export function barStep(index: number, count: number): number {
  if (count <= BAR_STEPS + 1) return Math.max(0, index);
  return Math.max(0, Math.min(BAR_STEPS, Math.round((index * BAR_STEPS) / (count - 1))));
}

export function chartSummary(series: CommitSeries): string {
  const b = series.buckets;
  if (b.length === 0) return 'No commits to show.';
  const total = b.reduce((s, x) => s + x.total, 0);
  const declared = b.reduce((s, x) => s + x.declared, 0);
  const busiest = b.reduce((best, x) => (x.total > best.total ? x : best), b[0] as SeriesBucket);
  const first = b[0] as SeriesBucket;
  const last = b[b.length - 1] as SeriesBucket;
  const per = perWord(series.interval);
  return (
    `${plural(total, 'commit')} checked, grouped by ${per}, from ${bucketLabel(series.interval, first.start)} ` +
    `to ${bucketLabel(series.interval, last.start)}. ${declared} of them carry declared AI use. ` +
    `Busiest ${per}: ${bucketLabel(series.interval, busiest.start)} with ${plural(busiest.total, 'commit')}.`
  );
}

/** Marker rows under the bars (top to bottom) and their words. */
const MARK_ROW: Readonly<Record<MarkerKind, number>> = { proof: 0, lead: 1, 'config-added': 2, 'config-removed': 2, 'change-point': 2 };
export const MARK_WORDS: Readonly<Record<MarkerKind, string>> = {
  proof: 'Declared AI use (proof)',
  lead: 'Reads like an AI agent’s, no signature ("Where to look")',
  'config-added': 'AI tool config file added',
  'config-removed': 'AI tool config file deleted',
  'change-point': 'Messages start to read more like an AI agent’s (estimated)',
};

/** Index of the bucket a date falls in, or -1 outside the chart. */
export function bucketIndex(buckets: readonly SeriesBucket[], iso: string): number {
  const day = iso.slice(0, 10);
  if (buckets.length === 0 || day < (buckets[0]?.start ?? '')) return -1;
  let i = 0;
  while (i + 1 < buckets.length && (buckets[i + 1]?.start ?? '') <= day) i++;
  return i;
}

/** One marker per bucket and kind (the first); `more` = how many others it stands for. */
export function placeMarkers(buckets: readonly SeriesBucket[], markers: readonly TimelineMarker[]): Array<{ m: TimelineMarker; at: number; more: number }> {
  const byKey = new Map<string, { m: TimelineMarker; at: number; more: number }>();
  for (const m of markers) {
    const i = bucketIndex(buckets, m.date);
    if (i < 0) continue;
    const key = `${String(i)}|${m.kind}`;
    const had = byKey.get(key);
    if (had) had.more++;
    else byKey.set(key, { m, at: i, more: 0 });
  }
  return [...byKey.values()];
}

export function CommitChart({ series, markers = [] }: { series: CommitSeries; markers?: readonly TimelineMarker[] }) {
  const buckets = series.buckets;
  if (buckets.length === 0) {
    return <p class="muted">No commits to chart.</p>;
  }

  const count = buckets.length;
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const slot = W / count;
  const barW = slot * BAR_FILL;
  const y = (v: number) => BASE - (v / max) * (BASE - HEAD);
  const covered = firstCoveredIndex(series);
  const first = buckets[0] as SeriesBucket;
  const last = buckets[count - 1] as SeriesBucket;
  const per = perWord(series.interval);
  // A long chart keeps a readable bar width and scrolls sideways inside its own box. A box that
  // scrolls must be reachable with the keyboard, so it then takes focus and has a name.
  const scrolls = count >= SCROLLS_FROM;
  const placed = placeMarkers(buckets, markers);
  const kinds = (Object.keys(MARK_WORDS) as MarkerKind[]).filter((k) => placed.some((p) => p.m.kind === k));
  const change = placed.find((p) => p.m.kind === 'change-point');

  return (
    <figure class="chart">
      <p class="chart__unit">Commits per {per}</p>
      <div class="chart__frame">
        <div class="chart__y nums" aria-hidden="true">
          <span>{max}</span>
          <span>0</span>
        </div>
        <div
          class="chart__scroll"
          tabIndex={scrolls ? 0 : undefined}
          role={scrolls ? 'group' : undefined}
          aria-label={scrolls ? 'Commits over time: the chart scrolls sideways' : undefined}
        >
          <div class="chart__plot" style={{ '--chart-n': count }}>
            <div class="chart__canvas">
              <svg
                class="chart__svg"
                viewBox={`0 0 ${W} ${H}`}
                role="img"
                aria-labelledby="chart-title chart-desc"
                preserveAspectRatio="none"
              >
                <title id="chart-title">Commits over time</title>
                <desc id="chart-desc">{chartSummary(series)}</desc>

                {covered > 0 && <rect class="chart-nodata" x={0} y={0} width={covered * slot} height={BASE} />}

                {buckets.map((b, i) => {
                  const x = i * slot + (slot - barW) / 2;
                  return (
                    <g key={b.start} class="chart-bar" style={stagger(barStep(i, count), BAR_STEPS)}>
                      <title>{bucketTitle(series.interval, b)}</title>
                      {/* Unseen, as tall as the chart: the tooltip also shows above a short bar. */}
                      <rect class="chart-hit" x={i * slot} y={0} width={slot} height={BASE} />
                      {b.total > 0 && <rect class="chart-total" x={x} y={y(b.total)} width={barW} height={BASE - y(b.total)} />}
                      {b.declared > 0 && (
                        <rect class="chart-declared" x={x} y={y(b.declared)} width={barW} height={BASE - y(b.declared)} />
                      )}
                    </g>
                  );
                })}

                {change && <line class="chart-change" x1={(change.at + 0.5) * slot} x2={(change.at + 0.5) * slot} y1={HEAD} y2={BASE} />}
                <line class="chart-axis" x1={0} x2={W} y1={BASE} y2={BASE} />
              </svg>
              {covered > 0 && (
                <span class="chart__nodata-label" aria-hidden="true" style={{ '--chart-nodata': Number((covered / count).toFixed(4)) }}>
                  no pull request data
                </span>
              )}
            </div>
            {placed.length > 0 && (
              <ul class="chart-marks" aria-label="Timeline markers: each opens GitHub">
                {placed.map(({ m, at, more }) => (
                  <li key={`${m.kind}-${String(at)}`} class={`chart-mark chart-mark--${m.kind}`} style={{ '--at': Number(((at + 0.5) / count).toFixed(4)), '--row': MARK_ROW[m.kind] }}>
                    <a href={m.url} rel="noopener noreferrer" title={more > 0 ? `${m.label} (and ${String(more)} more here)` : m.label}>
                      <span class="chart-mark__dot" aria-hidden="true" />
                      <span class="visually-hidden">
                        {m.label}
                        {more > 0 ? ` (and ${String(more)} more in this ${per})` : ''}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <div class="chart__x nums" aria-hidden="true">
              <span>{bucketLabel(series.interval, first.start)}</span>
              {count > 1 && <span>{bucketLabel(series.interval, last.start)}</span>}
            </div>
          </div>
        </div>
      </div>

      <figcaption class="chart__caption">
        <ul class="chart-legend">
          <li>
            <span class="chart-swatch chart-swatch--declared" aria-hidden="true" /> Commits with declared AI use
          </li>
          <li>
            <span class="chart-swatch chart-swatch--total" aria-hidden="true" /> Other commits
          </li>
          {kinds.map((k) => (
            <li key={k}>
              <span class={`chart-mark__dot chart-mark__dot--key chart-mark--${k}`} aria-hidden="true" /> {MARK_WORDS[k]}
            </li>
          ))}
          {covered > 0 && (
            <li>
              <span class="chart-swatch chart-swatch--nodata" aria-hidden="true" /> No pull request data for this period, so
              squash-merged work there could not be credited
            </li>
          )}
        </ul>
        {series.prCoverage.kind === 'none' && (
          <p class="chart__missing">
            The pull request list could not be fetched, so squash-merged work could not be credited anywhere on this
            chart.
          </p>
        )}
        {markers.length > 0 && (
          <details class="chart-table">
            <summary>Show the timeline markers as a list</summary>
            <ul class="chart-marklist">
              {markers.map((m, i) => (
                <li key={`${m.kind}-${String(i)}`}>
                  <span class="nums">{formatDate(m.date)}</span> · {MARK_WORDS[m.kind]}:{' '}
                  <a href={m.url} rel="noopener noreferrer">
                    {m.label}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
        <details class="chart-table">
          <summary>Show the chart as a table</summary>
          <div class="table-wrap">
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
          </div>
        </details>
      </figcaption>
    </figure>
  );
}
