/**
 * Learning from real scans (round 2, step 3), the browser side:
 *  - sendRecord: after a NEW scan (the server's cache said "miss"), post the anonymous summary
 *    (src/engine/record.ts) to /api/record. Once; failures are ignored.
 *  - Feedback: "Is this right?" with Yes / No, more AI / No, less AI and an optional
 *    "I maintain this repo". Posts to /api/feedback once per repo and HEAD on this device
 *    (remembered in localStorage). Anonymous: nothing about the visitor is sent.
 */
import { useState } from 'preact/hooks';
import { buildRecord } from '../../engine/record';
import type { Report } from '../../engine/types';
import type { FetchLike } from './load';

export const RECORD_PATH = '/api/record';
export const FEEDBACK_PATH = '/api/feedback';

const post = (fetchImpl: FetchLike, path: string, body: unknown) =>
  fetchImpl(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(
    () => undefined,
    () => undefined,
  );

/** Post the anonymous summary of a new scan. Does nothing without a HEAD sha. */
export function sendRecord(report: Report, depth: string, fetchImpl: FetchLike): Promise<void> {
  const summary = buildRecord(report, depth);
  if (!summary) return Promise.resolve();
  return post(fetchImpl, RECORD_PATH, { repo: summary.repo, head: summary.head, summary });
}

export type FeedbackAnswer = 'right' | 'more-ai' | 'less-ai';

const ANSWERS: ReadonlyArray<{ id: FeedbackAnswer; label: string }> = [
  { id: 'right', label: 'Yes' },
  { id: 'more-ai', label: 'No, more AI' },
  { id: 'less-ai', label: 'No, less AI' },
];

const storageKey = (repo: string, head: string) => `provably:feedback:${repo.toLowerCase()}@${head}`;

function answered(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export interface FeedbackProps {
  report: Report;
  fetchImpl?: FetchLike;
}

/** "Is this right?" under the reasons. Hidden for reports without a HEAD sha. */
export function Feedback({ report, fetchImpl = (input, init) => fetch(input, init) }: FeedbackProps) {
  const head = report.source.headSha;
  const repo = report.repo.nameWithOwner;
  const key = head ? storageKey(repo, head) : '';
  const [done, setDone] = useState(() => (head ? answered(key) : false));
  const [maintainer, setMaintainer] = useState(false);
  if (!head) return null;

  const answer = (id: FeedbackAnswer) => {
    setDone(true);
    try {
      localStorage.setItem(key, id);
    } catch {
      // Not remembered: the answer is still sent once from this page.
    }
    void post(fetchImpl, FEEDBACK_PATH, { repo, head, answer: id, maintainer, likelihood: report.estimate.percent });
  };

  return (
    <div class="feedback" role="group" aria-labelledby="feedback-title">
      {done ? (
        <p class="feedback__thanks" role="status">
          Thanks. Answers like yours help make Provably more accurate.
        </p>
      ) : (
        <>
          <p id="feedback-title" class="feedback__title">
            Is this right?
          </p>
          <div class="feedback__answers">
            {ANSWERS.map((a) => (
              <button key={a.id} type="button" class="btn btn--quiet btn--small" onClick={() => answer(a.id)}>
                {a.label}
              </button>
            ))}
          </div>
          <label class="feedback__maintainer">
            <input type="checkbox" checked={maintainer} onChange={(e) => setMaintainer((e.currentTarget as HTMLInputElement).checked)} />
            I maintain this repo
          </label>
        </>
      )}
    </div>
  );
}
