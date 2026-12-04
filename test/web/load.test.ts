import { describe, expect, it } from 'vitest';
import { DEMO_MODE_PREFIX, fetchScan, type FetchLike } from '../../src/web/report/load';

const jsonFetch =
  (status: number, body: unknown): FetchLike =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('fetchScan', () => {
  it('shows the demo server notice instead of "repo not found"', async () => {
    const message = `${DEMO_MODE_PREFIX}: example-org/widget. To scan real repos, use npm run dev:node.`;
    const res = await fetchScan(
      { owner: 'facebook', name: 'react' },
      jsonFetch(404, { error: { code: 'not_found_or_private', message } }),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('not_found_or_private');
    expect(res.error.message).toBe(message);
  });

  it('keeps the friendly text for an ordinary not-found error', async () => {
    const res = await fetchScan(
      { owner: 'facebook', name: 'react' },
      jsonFetch(404, { error: { code: 'not_found_or_private', message: 'Not found.' } }),
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toContain('GitHub has no public repo called facebook/react');
  });
});
