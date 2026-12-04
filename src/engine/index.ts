/**
 * Byline detection engine: one pure function from GitHub data to a report.
 * Runs in the browser (the Worker has only 10 ms CPU), in Vitest, and in scripts/.
 * Pure and deterministic: no network, no clock, no randomness, no DOM/Node/Workers APIs
 * (src/engine/tsconfig.json enforces the last part).
 */
import type { Report, ScanData } from './types';

export * from './types';
export * from './repo';
export * from './github-urls';
export * from './merge-style';
export * from './counting';
export * from './detectors';
export * from './config-files';

/**
 * Analyse a scan. Must never throw on well-formed ScanData (tolerate empty arrays, nulls,
 * unknown __typename values); throw only for an unsupported scan.schemaVersion.
 */
export function analyze(scan: ScanData): Report {
  void scan;
  throw new Error('not implemented');
}
