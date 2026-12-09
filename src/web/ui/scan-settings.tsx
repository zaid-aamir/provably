/**
 * "Scan settings": a small disclosure on the home page (under the search) and on the report page
 * (above the AI likelihood). History depth (Standard, Deep, Max) and the code check. A native
 * <details> element, so it opens with the keyboard and screen readers with no extra code.
 * Styles: ".scan-settings" in styles/home.css.
 */
import { codeCheckAvailable } from '../../engine/model';
import { SCAN_DEPTHS, type ScanDepth } from '../../engine/types';
import type { ScanSettings } from '../scan-settings';
import { Icon } from './icons';

const DEPTH_HINT: Readonly<Record<ScanDepth, string>> = {
  standard: 'Latest 500 commits and 200 pull requests. About 10–30 seconds.',
  deep: 'Latest 2,000 commits and 600 pull requests. Steadier, and a real "before" to compare with. About a minute.',
  max: 'Latest 5,000 commits and 1,000 pull requests, as far as our GitHub allowance goes. A few minutes.',
};

const DEPTHS: readonly ScanDepth[] = ['standard', 'deep', 'max'];

/** "Deep scan + code check" for the summary line. */
export function settingsSummary(s: ScanSettings): string {
  const name = `${SCAN_DEPTHS[s.depth].label} scan`;
  return s.code && codeCheckAvailable() ? `${name} + code check` : name;
}

export interface ScanSettingsControlProps {
  value: ScanSettings;
  onChange: (s: ScanSettings) => void;
  /** Unique per page (ids for labels). */
  idBase: string;
}

export function ScanSettingsControl({ value, onChange, idBase }: ScanSettingsControlProps) {
  return (
    <details class="scan-settings">
      <summary class="scan-settings__summary">
        <Icon name="gear" size={16} />
        Scan settings: <span class="scan-settings__current">{settingsSummary(value)}</span>
      </summary>
      <div class="scan-settings__panel">
        <fieldset class="scan-settings__group">
          <legend class="scan-settings__legend">History depth</legend>
          {DEPTHS.map((d) => (
            <label key={d} class="scan-settings__option" for={`${idBase}-depth-${d}`}>
              <input
                type="radio"
                id={`${idBase}-depth-${d}`}
                name={`${idBase}-depth`}
                value={d}
                checked={value.depth === d}
                onChange={() => onChange({ ...value, depth: d })}
              />
              <span class="scan-settings__text">
                <span class="scan-settings__name">{SCAN_DEPTHS[d].label}</span>
                <span class="scan-settings__hint">{DEPTH_HINT[d]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {codeCheckAvailable() && (
        <label class="scan-settings__option scan-settings__option--check" for={`${idBase}-code`}>
          <input type="checkbox" id={`${idBase}-code`} checked={value.code} onChange={(e) => onChange({ ...value, code: e.currentTarget.checked })} />
          <span class="scan-settings__text">
            <span class="scan-settings__name">Code check</span>
            <span class="scan-settings__hint">
              Reads 12 code changes spread over the history (skipping tests, lockfiles and generated files) and compares recent code
              with this repo&apos;s older code. A light signal.
            </span>
          </span>
        </label>
        )}
        <p class="scan-settings__note">Deeper scans count as several scans toward your limit. Your choice is remembered on this device.</p>
      </div>
    </details>
  );
}
