/**
 * The likelihood card: the hero of the report. ONE number, the AI likelihood ("AI likelihood: 72%",
 * the calibrated chance this repo was built with substantial AI help), a ring of ticks that fills
 * to it, then "What moved it": the 3-5 signals that moved it most, each marked up (towards AI) or
 * down (towards human work). The proof follows under the card ("Proof we found"). No verdict
 * words and no "X% of the code is AI" figure. The estimate is computed by the engine
 * (src/engine/estimate.ts); this only draws it.
 *
 * Motion: the card rises, the ring's ticks pop in one after another (transform and opacity
 * only), the number counts up and the reasons follow. Reduced motion shows the final state.
 */
import type { ComponentChildren } from 'preact';
import type { Estimate } from '../../engine/estimate';
import { CountUp } from '../ui/count-up';
import { stagger } from '../ui/motion';

/** Ticks around the ring. */
export const RING_TICKS = 40;

/** Where the About page explains how the likelihood is measured. */
export const ACCURACY_HREF = '/about#estimate-accuracy';

/** At or above this the ring turns blush (the site's 50% point: "likely built with AI help"). */
export const RING_ACCENT_AT = 50;

/** One plain line under the number: what the likelihood is about, or that the proof settles it. */
export function claimLine(estimate: Estimate): string {
  return estimate.basis === 'declared'
    ? 'Declared AI use on the record settles it: most of the recent work says it was made with AI.'
    : 'How likely it is that this repo was built with substantial help from AI, from patterns in its commits and pull requests and the proof below.';
}

export interface LikelihoodCardProps {
  estimate: Estimate;
  /** "Deep scan: 2,000 commits, 600 pull requests." (null: a standard scan). */
  depth?: string | null;
  /** Why a deeper scan stopped early, or null. */
  depthStopped?: string | null;
  /** Below the reasons: the "Is this right?" control. */
  children?: ComponentChildren;
}

export function LikelihoodCard({ estimate, depth = null, depthStopped = null, children }: LikelihoodCardProps) {
  const on = Math.round((estimate.percent / 100) * RING_TICKS);
  const thin = estimate.thin ?? null; // absent in reports made before round 2
  return (
    <section class={`likelihood${estimate.percent >= RING_ACCENT_AT ? ' likelihood--high' : ''} rise`} aria-labelledby="likelihood-title">
      <div class="likelihood__dial" aria-hidden="true">
        <svg class="likelihood__ring" viewBox="0 0 120 120" focusable="false">
          {Array.from({ length: RING_TICKS }, (_, i) => (
            <g key={i} transform={`rotate(${String((i * 360) / RING_TICKS)} 60 60)`}>
              <line
                class={i < on ? 'likelihood__tick likelihood__tick--on' : 'likelihood__tick'}
                x1="60"
                y1="6"
                x2="60"
                y2="19"
                style={i < on ? { '--i': i } : undefined}
              />
            </g>
          ))}
        </svg>
        <p class="likelihood__figure nums">
          <CountUp value={estimate.percent} durationMs={1200} delayMs={300} />
          <span class="likelihood__unit">%</span>
        </p>
      </div>

      <div class="likelihood__body">
        <p class="likelihood__eyebrow">Provably&apos;s estimate</p>
        <h2 id="likelihood-title" class="likelihood__title">
          AI likelihood: <span class="nums">{estimate.percent}%</span>
        </h2>
        <p class="likelihood__claim">{claimLine(estimate)}</p>
        {thin && <p class="likelihood__thin">{thin}</p>}
        {depth && <p class="likelihood__depth nums">{depth}</p>}
        {depthStopped && <p class="likelihood__depth">{depthStopped}</p>}

        {estimate.reasons.length > 0 && (
          <>
            <h3 class="likelihood__why">What moved it</h3>
            <ul class="likelihood__reasons">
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
          </>
        )}
        {children}
      </div>
    </section>
  );
}
