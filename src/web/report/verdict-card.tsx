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
import type { Estimate } from '../../engine/estimate';
import { ESTIMATE_SHARE, VERDICT_LABEL } from '../../engine/model';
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

const pc = (x: number) => `${String(Math.round(x * 100))}%`;

/** "About 35% of the work reads like AI (likely 20–50%)", or null without the text model. */
export function shareLine(estimate: Estimate): string | null {
  const s = estimate.share ?? null; // absent in reports made before December 2026
  if (!s) return null;
  if (s.high < 0.05) return "Under 5% of the work reads like an AI agent's.";
  return `About ${pc(s.value)} of the work reads like an AI agent's (likely ${pc(s.low)}–${pc(s.high)}).`;
}

/** "Right on 78% of team projects (5 or more authors) we tested", or null. */
export function kindAccuracyLine(estimate: Estimate): string | null {
  const k = estimate.kindAccuracy ?? null;
  if (!k || k.repos < 10 || estimate.basis === 'declared') return null;
  return `The pattern check was right on ${pc(k.accuracy)} of the ${String(k.repos)} ${k.label} we tested it on.`;
}

export interface VerdictCardProps {
  estimate: Estimate;
  /** "Deep scan: 2,000 commits, 600 pull requests, 12 code samples." (null: a standard scan). */
  depth?: string | null;
  /** Why a deeper scan stopped early, or null. */
  depthStopped?: string | null;
}

export function VerdictCard({ estimate, depth = null, depthStopped = null }: VerdictCardProps) {
  const cantTell = estimate.verdict === 'cant-tell';
  const on = cantTell ? 0 : Math.round((estimate.percent / 100) * RING_TICKS);
  const share = `${String(Math.round(ESTIMATE_SHARE * 100))}%`;
  const accuracy = accuracyLine(estimate);
  const range = shareLine(estimate);
  const kindLine = kindAccuracyLine(estimate);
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
        {cantTell ? (
          <p class="verdict__figure verdict__figure--unknown">?</p>
        ) : (
          <p class="verdict__figure nums">
            <CountUp value={estimate.percent} durationMs={1200} delayMs={300} />
            <span class="verdict__unit">%</span>
          </p>
        )}
      </div>

      <div class="verdict__body">
        <p class="verdict__eyebrow">Provably&apos;s verdict</p>
        <h2 id="verdict-title" class="verdict__title">
          {VERDICT_LABEL[estimate.verdict]}
        </h2>
        {cantTell ? (
          <p class="verdict__claim">The history we could read doesn&apos;t say clearly whether {share} or more was built with AI.</p>
        ) : (
          <p class="verdict__claim">
            <strong class="nums">{estimate.percent}% chance</strong> that {share} or more of this repo was built with AI.
          </p>
        )}
        {range && <p class="verdict__range nums">{range}</p>}
        {depth && <p class="verdict__depth nums">{depth}</p>}
        {depthStopped && <p class="verdict__depth">{depthStopped}</p>}

        {(estimate.hard ?? []).length > 0 && (
          <>
            <h3 class="verdict__why">Hard to judge because</h3>
            <ul class="verdict__hard">
              {(estimate.hard ?? []).map((h) => (
                <li key={h.id} class="hard-reason">
                  {h.text}
                </li>
              ))}
            </ul>
          </>
        )}

        <h3 class="verdict__why">{cantTell ? 'What we did see' : 'Why we think so'}</h3>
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

        {(accuracy ?? kindLine) && (
          <p class="verdict__accuracy">
            <a href={ACCURACY_HREF}>{kindLine ?? accuracy}</a>
          </p>
        )}
      </div>
    </section>
  );
}
