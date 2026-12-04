import type { Report, ScanData } from '../../src/engine/types';
import type { FetchLike } from '../../src/web/report/load';
import reportJson from '../fixtures/web/report-sample.json';
import scanJson from '../fixtures/sample-scan.json';

/**
 * A fresh deep copy of the hand-made sample Report (tests may mutate it).
 * JSON imports widen literal unions ("A" -> string, links -> Link[]), so the cast goes through
 * unknown; report-fixture.test.ts checks the fixture's shape at runtime instead.
 */
export function sampleReport(): Report {
  return structuredClone(reportJson) as unknown as Report;
}

export function sampleScan(): ScanData {
  return structuredClone(scanJson);
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** A fetch that answers every call with `make()`. */
export function fetchReturning(make: () => Response | Promise<Response>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: string) => {
    calls.push(input);
    return make();
  }) as FetchLike & { calls: string[] };
  fn.calls = calls;
  return fn;
}

/** CLAUDE.md wording rules: these phrases must never appear anywhere in the UI. */
export const FORBIDDEN_WORDING = /\bai[\s-]*generated\b|\bhuman[\s-]*written\b/i;
