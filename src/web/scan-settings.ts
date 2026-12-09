/**
 * The visitor's scan settings: history depth and the code check. Remembered in localStorage
 * (every access in try/catch: private modes and blocked storage throw), and carried in the report
 * address (?depth=deep&code=1) so a shared link reads the same way. The address wins.
 */
import { isScanDepth } from '../engine/depth';
import type { ScanDepth } from '../engine/types';

export interface ScanSettings {
  depth: ScanDepth;
  code: boolean;
}

export const DEFAULT_SETTINGS: ScanSettings = { depth: 'standard', code: false };

export const SETTINGS_STORAGE_KEY = 'provably:scan-settings';

export function loadSettings(): ScanSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw === null) return DEFAULT_SETTINGS;
    const v = JSON.parse(raw) as Partial<ScanSettings>;
    return { depth: isScanDepth(v.depth) ? v.depth : 'standard', code: v.code === true };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: ScanSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the choice still applies to this page.
  }
}

/** Settings from an address's query, over `base`. */
export function settingsFromSearch(search: string, base: ScanSettings): ScanSettings {
  const q = new URLSearchParams(search);
  const depth = q.get('depth');
  const code = q.get('code');
  return {
    depth: isScanDepth(depth) ? depth : base.depth,
    code: code === null ? base.code : code === '1',
  };
}

/** "?depth=deep&code=1" ("" for the defaults). */
export function settingsQuery(s: ScanSettings): string {
  const q = new URLSearchParams();
  if (s.depth !== 'standard') q.set('depth', s.depth);
  if (s.code) q.set('code', '1');
  const out = q.toString();
  return out === '' ? '' : `?${out}`;
}

export function sameSettings(a: ScanSettings, b: ScanSettings): boolean {
  return a.depth === b.depth && a.code === b.code;
}
