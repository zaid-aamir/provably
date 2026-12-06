/**
 * The nodes of the branch line: the site's one drawing language (docs/design.md).
 *
 *   main     a solid dot: a commit on the main branch with a declared AI credit
 *   squash   a hollow ring on the line, with a dashed side branch out to a blush dot: the squash
 *            commit on main has no credit; SquashTrace found it in the pull request
 *   empty    a dashed hollow ring: nothing there (a repo Provably cannot see)
 *   pending  a dashed ring: a scan step that has not started
 *   active   a ring with a blush centre and a ring that pulses outwards: the step running now
 *   done     a blush dot with a tick: a finished step
 *
 * Each node is an aria-hidden drawing; the words next to it say what it means. The line itself
 * is drawn by whoever uses the node (a border or a pseudo-element).
 *
 * Size and place: every drawing is 24 units tall, and the line runs down through x = 12, the
 * middle of the node. All kinds are square except "squash", which is 40 units wide (the side
 * branch reaches out to the right), so its line is 30% of the way across, not half.
 * Set the height with the custom property --node-size (24px by default); the width follows.
 * Hollow rings are filled with --node-bg: set it to the colour of the surface behind the node.
 * Colours are in styles/base.css ("Rail nodes"); inside .on-slate they switch by themselves.
 */

export type RailNodeKind = 'main' | 'squash' | 'empty' | 'pending' | 'active' | 'done';

export interface RailNodeProps {
  kind: RailNodeKind;
}

/** Dashes are 6.2 units long with their gap; these lengths make a whole number fit each ring. */
const EMPTY_RING_LENGTH = 43.4; // 7 dashes around r = 7
const PENDING_RING_LENGTH = 49.6; // 8 dashes around r = 8

function shapes(kind: RailNodeKind) {
  switch (kind) {
    case 'main':
      return <circle class="node__dot" cx="12" cy="12" r="6" />;
    case 'squash':
      return (
        <>
          <path class="node__branch" d="M12 0C12 8 30 4.5 30 12C30 19.5 12 16 12 24" />
          <circle class="node__ring" cx="12" cy="12" r="4.5" />
          <circle class="node__credit" cx="30" cy="12" r="6.5" />
        </>
      );
    case 'empty':
      return <circle class="node__ring node__ring--dashed" cx="12" cy="12" r="7" pathLength={EMPTY_RING_LENGTH} />;
    case 'pending':
      return (
        <circle
          class="node__ring node__ring--dashed node__ring--pending"
          cx="12"
          cy="12"
          r="8"
          pathLength={PENDING_RING_LENGTH}
        />
      );
    case 'active':
      return (
        <>
          <circle class="node__pulse" cx="12" cy="12" r="8" />
          <circle class="node__ring node__ring--active" cx="12" cy="12" r="8" />
          <circle class="node__core" cx="12" cy="12" r="3.5" />
        </>
      );
    case 'done':
      return (
        <>
          <circle class="node__credit" cx="12" cy="12" r="8.5" />
          <path class="node__tick" d="M8.2 12.3l2.7 2.7 5-5.6" />
        </>
      );
  }
}

export function RailNode({ kind }: RailNodeProps) {
  return (
    <svg
      class={`rail-node rail-node--${kind}`}
      viewBox={kind === 'squash' ? '0 0 40 24' : '0 0 24 24'}
      aria-hidden="true"
      focusable="false"
    >
      {shapes(kind)}
    </svg>
  );
}
