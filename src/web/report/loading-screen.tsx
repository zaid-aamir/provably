/**
 * The scanning screen: a slate card with "step 2 of 4" beside four steps drawn as commits on
 * a line, then placeholders in the shape of the report that is coming.
 *
 * What is real and what is paced: the Worker does the whole scan (commits, pull requests,
 * SquashTrace) in ONE request, so the browser cannot know which of the first three steps is
 * running. Only two moments are real: the request is still out ("fetching"), and the data has
 * arrived and the browser is working out the report ("analysing", step 4). While fetching, the
 * steps move on a fixed clock (STEP_AT_MS) and then wait on step 3 for as long as it takes.
 * They never show step 4, or "done" for everything, before the data is really here.
 */
import { useEffect, useState } from 'preact/hooks';
import { repoKey, type RepoRef } from '../../engine/repo';
import { RailNode } from '../ui/graph';
import { Icon } from '../ui/icons';

export interface LoadingScreenProps {
  repo: RepoRef;
  phase: 'fetching' | 'analysing';
  /** A deeper scan's progress ("Reading older history… 2 of 3"): shown on step 3 while set. */
  progress?: string | null;
}

/** The four steps, in order. `detail` is shown under the step while it is the current one. */
export const SCAN_STEPS = [
  { label: 'Reading commits…', detail: 'The latest 500 commits.' },
  { label: 'Checking pull requests…', detail: 'The latest 200 merged pull requests.' },
  {
    label: 'Looking for hidden AI credits (SquashTrace)…',
    detail: 'Credits that squash merges dropped from the main branch.',
  },
  { label: 'Building your report', detail: 'Working it out in your browser.' },
] as const;

/** While fetching: when step 2 and then step 3 are shown, in ms after the scan starts. */
export const STEP_AT_MS = [2500, 6000] as const;

/** "N seconds so far." appears once the scan has taken this long. */
export const ELAPSED_AFTER_SECONDS = 10;

/** Placeholder rows under the card. */
const SKELETON_ROWS = [0, 1, 2] as const;

export function LoadingScreen({ repo, phase, progress = null }: LoadingScreenProps) {
  /** How far the clock has moved the steps while fetching: 0, 1 or 2 (steps 1 to 3). */
  const [paced, setPaced] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const key = repoKey(repo);

  // One clock per scan. It starts again if the page is reused for another repo.
  useEffect(() => {
    setPaced(0);
    setSeconds(0);
    const timers = STEP_AT_MS.map((ms, i) => setTimeout(() => setPaced(i + 1), ms));
    const tick = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => {
      for (const t of timers) clearTimeout(t);
      clearInterval(tick);
    };
  }, [key]);

  const last = SCAN_STEPS.length - 1;
  const current = phase === 'analysing' ? last : progress ? last - 1 : Math.min(paced, last - 1);
  const step = SCAN_STEPS[current] ?? SCAN_STEPS[0];

  return (
    <>
      <section class="loading on-slate rise" aria-label="Scan progress">
        {/* The one live region: its text changes only when the step changes, so a screen
            reader hears each step once. The seconds counter is kept out of it on purpose. */}
        <p class="visually-hidden" role="status">
          {`Step ${current + 1} of ${SCAN_STEPS.length}: ${step.label}${progress && current === last - 1 ? ` ${progress}` : ''}`}
        </p>

        <div class="loading__row">
          {/* The same words as the live region, drawn large; hidden from screen readers so
              they are not read twice. */}
          <p class="loading__count" aria-hidden="true">
            <span class="loading__count-word">step</span>
            <b class="loading__count-num" key={current}>
              {current + 1}
            </b>
            <span class="loading__count-word">of {SCAN_STEPS.length}</span>
          </p>

          <ol class="stepper">
            {SCAN_STEPS.map((s, i) => {
              const status = i < current ? 'done' : i === current ? 'active' : 'pending';
              return (
                <li key={s.label} class={`stepper__item is-${status}`} aria-current={status === 'active' ? 'step' : undefined}>
                  <span class="stepper__node">
                    <RailNode kind={status} />
                  </span>
                  <span class="stepper__label">{s.label}</span>
                  {status === 'done' && <span class="stepper__note">Done</span>}
                  {status === 'active' && <span class="stepper__note">{progress && i === last - 1 ? progress : s.detail}</span>}
                </li>
              );
            })}
          </ol>
        </div>

        <div class="loading__notes">
          <div class="loading__note">
            <Icon name="lock" size={18} />
            <p>
              Provably only reads what GitHub already shows to everyone. Nothing in the repo is changed, and you don't
              need an account.
            </p>
          </div>
          <div class="loading__note">
            <Icon name="info" size={18} />
            <p>You can leave this tab open. The report appears here when it is ready.</p>
          </div>
          <div class="loading__note">
            <Icon name="clock" size={18} />
            <p>
              A first scan usually takes 10 to 30 seconds; big repos can take longer. After that, results are saved for
              a while, so the next visit is quick.
            </p>
            {/* Always there (empty at first), so the card does not grow when the line appears. */}
            <p class="loading__elapsed">{seconds >= ELAPSED_AFTER_SECONDS ? `${seconds} seconds so far.` : ''}</p>
          </div>
        </div>
      </section>

      {/* Placeholders in the shape of the report: the tab strip, then evidence rows on one
          white panel, hung on a branch line that is dashed because nothing is known yet. */}
      <div class="skeleton fade-in" aria-hidden="true">
        <div class="skeleton__tabs">
          <span class="skeleton__bar skeleton__bar--tab" />
          <span class="skeleton__bar skeleton__bar--tab" />
          <span class="skeleton__bar skeleton__bar--tab" />
          <span class="skeleton__bar skeleton__bar--tab" />
        </div>
        <div class="skeleton__panel">
          {SKELETON_ROWS.map((i) => (
            <div class="skeleton__row" key={i}>
              <span class="skeleton__node">
                <RailNode kind="pending" />
              </span>
              <div class="skeleton__body">
                <span class="skeleton__bar skeleton__bar--label" />
                <span class="skeleton__bar skeleton__bar--line" />
                <span class="skeleton__bar skeleton__bar--meta" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
