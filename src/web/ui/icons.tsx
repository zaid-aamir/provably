/**
 * The site's small line icons. Each is one path on a 24-unit grid, drawn with the current text
 * colour (class "icon" in styles/base.css). They are decoration: always aria-hidden, so the
 * words next to them carry the meaning.
 */

export type IconName = 'arrow-left' | 'check' | 'copy' | 'link' | 'badge' | 'search' | 'info' | 'clock' | 'lock' | 'alert' | 'gear';

/** A circle of radius 9 in the middle of the grid, shared by the round icons. */
const RING = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z';

const PATHS: Record<IconName, string> = {
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M11.5 9h6a2.5 2.5 0 0 1 2.5 2.5v6a2.5 2.5 0 0 1-2.5 2.5h-6A2.5 2.5 0 0 1 9 17.5v-6A2.5 2.5 0 0 1 11.5 9zM5.5 15A2.5 2.5 0 0 1 4 12.7V6.5A2.5 2.5 0 0 1 6.5 4h6.2A2.5 2.5 0 0 1 15 5.5',
  link: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2',
  badge: 'M5 7h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM10 7v10M13.5 12h4',
  search: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM16 16l4.5 4.5',
  info: `${RING}M12 11v5.5M12 7.6v.1`,
  clock: `${RING}M12 7v5l3.2 2`,
  lock: 'M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  alert: `${RING}M12 7.5v5.5M12 16.4v.1`,
  gear: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8',
};

export interface IconProps {
  name: IconName;
  /** Width and height in px. */
  size?: number;
}

export function Icon({ name, size = 18 }: IconProps) {
  return (
    <svg class="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
