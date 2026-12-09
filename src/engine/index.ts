/**
 * Provably detection engine: one pure function from GitHub data to a report.
 * Runs in the browser (the Worker has only 10 ms CPU), in Vitest, and in scripts/.
 * Pure and deterministic: no network, no clock, no randomness, no DOM/Node/Workers APIs
 * (src/engine/tsconfig.json enforces the last part).
 *
 * analyze(scan) (./analyze) must never throw on well-formed ScanData (tolerates empty arrays,
 * nulls, unknown __typename values); it throws only for an unsupported scan.schemaVersion.
 */
export * from './types';
export * from './repo';
export * from './github-urls';
export * from './merge-style';
export * from './counting';
export * from './detectors';
export * from './config-files';
export * from './insights';
export { analyze, TITLE_MAX_CHARS, type AnalyzeOptions } from './analyze';
export * from './estimate';
export * from './text-model';
export * from './change';
export * from './depth';
export * from './code-style';
export * from './score-dist';
export * from './record';
export * from './leads';
export * from './housekeeping';
export * from './timeline';
