/**
 * The verdict card: the hero of the report. The verdict ("Likely AI-built"), the chance in big
 * figures ("78% chance that 30% or more of this repo was built with AI"), a ring of ticks that
 * fills to the chance, and "Why we think so": the 3-5 signals that moved the estimate most,
 * each marked up (towards AI) or down (towards human). The estimate itself is computed by the
 * engine (src/engine/estimate.ts); this only draws it.
 *
 * Motion: the card rises, the ring's ticks pop in one after another (transform and opacity
 * only), the number counts up and the reasons follow. Reduced motion shows the final state.
 */
import { ESTIMATE_SHARE, VERDICT_LABEL, type Estimate } from '../../engine/estimate';
import { CountUp } from '../ui/count-up';
import { stagger } from '../ui/motion';

/** Ticks around the ring. */
export const RING_TICKS = 40;

/** Show "Accurate on X% of test repos" only when the held-out accuracy is at least this. */
export const ACCURACY_TO_SHOW = 0.8;

/** Where the About page explains the estimate's accuracy. */
export const ACCURACY_HREF = '/about#estimate-accuracy';

export function accuracyLine(estimate: Estimate): string | null {
  const a = estimate.model.accuracy;
  if (a === null || a < ACCURACY_TO_SHOW || estimate.model.testRepos === 0) return null;
  return `Accurate on ${String(Math.round(a * 100))}% of test repos`;
}

export function VerdictCard({ estimate }: { estimate: Estimate }) {
  const on = Math.round((estimate.percent / 100) * RING_TICKS);
  const share = `${String(Math.round(ESTIMATE_SHARE * 100))}%`;
  const accuracy = accuracyLine(estimate);
  return (
    <section class={`verdict verdict--${estimate.verdict} rise`} aria-labelledby="verdict-title">
      <div class="verdict__dial" aria-hidden="true">
        <svg class="verdict__ring" viewBox="0 0 120 120" focusable="false">
          {Array.from({ length: RING_TICKS }, (_, i) => (
            <g key={i} transform={`rotate(${String((i * 360) / RING_TICKS)} 60 60)`}>
              <line
                class={i < on ? 'verdict__tick verdict__tick--on' : 'verdict__tick'}
                x1="60"
                y1="6"
                x2="60"
                y2="19"
                style={i < on ? { '--i': i } : undefined}
              />
            </g>
          ))}
        </svg>
        <p class="verdict__figure nums">
          <CountUp value={estimate.percent} durationMs={1200} delayMs={300} />
          <span class="verdict__unit">%</span>
        </p>
      </div>

      <div class="verdict__body">
        <p class="verdict__eyebrow">Provably&apos;s verdict</p>
        <h2 id="verdict-title" class="verdict__title">
          {VERDICT_LABEL[estimate.verdict]}
        </h2>
        <p class="verdict__claim">
          <strong class="nums">{estimate.percent}% chance</strong> that {share} or more of this repo was built with AI.
        </p>

        <h3 class="verdict__why">Why we think so</h3>
        <ul class="verdict__reasons">
          {estimate.reasons.map((r, i) => (
            <li key={r.id} class={`reason reason--${r.direction} fade-in`} style={stagger(i + 4)}>
              <span class="reason__mark" aria-hidden="true">
                {r.direction === 'up' ? '↑' : '↓'}
              </span>
              <span class="visually-hidden">{r.direction === 'up' ? 'Points to AI: ' : 'Points to human work: '}</span>
              <span class="reason__text">{r.text}</span>
            </li>
          ))}
        </ul>

        {accuracy && (
          <p class="verdict__accuracy">
            <a href={ACCURACY_HREF}>{accuracy}</a>
          </p>
        )}
      </div>
    </section>
  );
}
