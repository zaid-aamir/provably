import { fireEvent, render, screen } from '@testing-library/preact';
import { h } from 'preact';
import { vi } from 'vitest';
import type { Report, ScanData } from '../../src/engine/types';
import { ReportPage } from '../../src/web/pages/report';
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

/* ---------- the report page ---------- */

/** The repo of the sample report and scan. */
export const REPO = { owner: 'example-org', name: 'widget' };
export const ORIGIN = 'https://byline.example';

/** Render the report page so that it loads a scan and analyze() answers with `report`. */
export function renderReady(report: Report = sampleReport(), headers: Record<string, string> = {}) {
  const fetchImpl = fetchReturning(() => jsonResponse(sampleScan(), 200, headers));
  const analyze = vi.fn((_scan: ScanData) => report);
  const utils = render(h(ReportPage, { repo: REPO, analyze, fetchImpl, origin: ORIGIN }));
  return { ...utils, fetchImpl, analyze };
}

/** Wait for the finished report. (The summary sits outside the tabs, so it is always there.) */
export async function reportReady(): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 2, name: 'Declared AI use' });
}

/**
 * Click the tab with this name. Testing Library's role queries ignore hidden panels, so a test
 * must open a tab before it queries inside it. (The Evidence tab's name includes its count,
 * "Evidence 6 items": use /^Evidence/.)
 */
export function openTab(name: string | RegExp): void {
  fireEvent.click(screen.getByRole('tab', { name }));
}

/** The panel of a report tab, open or not: 'evidence' | 'patterns' | 'questions' | 'about-scan'. */
export function reportPanel(id: string): HTMLElement {
  const panel = document.getElementById(`report-panel-${id}`);
  if (!panel) throw new Error(`No report panel "${id}"`);
  return panel;
}
