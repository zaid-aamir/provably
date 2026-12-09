/**
 * The code check's GitHub reads: sampled commit diffs from the REST API (one call each, in the
 * "diff" media type: plain text, smaller than JSON). The Worker never parses them: each diff is
 * read up to CODE_CAPS.diffBytes, then the stream is cancelled, and the blocks are joined as
 * bytes (`${CODE_DIFF_MARK} <sha>\n<diff>\n`). The browser measures the style.
 */
import { CODE_CAPS, CODE_DIFF_MARK } from '../engine/types';

export const GITHUB_REST_URL = 'https://api.github.com';

/** Stop the code check when the token's REST requests left fall under this. */
export const REST_RESERVE = 500;

export interface DiffDeps {
  token: string;
  fetch: typeof fetch;
  restUrl?: string;
  timeoutMs?: number;
}

export interface DiffsResult {
  /** The joined blocks. */
  bytes: Uint8Array;
  /** Diffs that arrived. */
  samples: number;
  calls: number;
  /** REST requests left on the token after the calls (null: unknown). */
  remaining: number | null;
  /** True when every requested diff arrived (only then is it cached). */
  complete: boolean;
}

const encoder = new TextEncoder();

async function readCapped(body: ReadableStream<Uint8Array>, cap: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = cap - size;
    chunks.push(value.length > room ? value.subarray(0, room) : value);
    size += Math.min(value.length, room);
    if (size >= cap) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return concat(chunks, size);
}

function concat(chunks: Uint8Array[], size?: number): Uint8Array {
  const out = new Uint8Array(size ?? chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Fetch the diffs of `shas` (validated 40-hex) of owner/name. Never throws for one bad diff. */
export async function fetchDiffs(deps: DiffDeps, owner: string, name: string, shas: readonly string[]): Promise<DiffsResult> {
  const base = deps.restUrl ?? GITHUB_REST_URL;
  let calls = 0;
  let remaining: number | null = null;
  let stop = false;
  const one = async (sha: string): Promise<Uint8Array | null> => {
    if (stop) return null;
    calls++;
    try {
      const res = await deps.fetch.call(globalThis, `${base}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits/${sha}`, {
        headers: {
          authorization: `bearer ${deps.token}`,
          accept: 'application/vnd.github.diff',
          'user-agent': 'provably-scanner',
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
      });
      const left = Number(res.headers.get('x-ratelimit-remaining'));
      if (res.headers.has('x-ratelimit-remaining') && Number.isFinite(left)) {
        remaining = remaining === null ? left : Math.min(remaining, left);
        if (left < REST_RESERVE) stop = true;
      }
      if (res.status !== 200 || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const diff = await readCapped(res.body as ReadableStream<Uint8Array>, CODE_CAPS.diffBytes);
      return concat([encoder.encode(`${CODE_DIFF_MARK} ${sha}\n`), diff, encoder.encode('\n')]);
    } catch {
      return null;
    }
  };
  const out: Array<Uint8Array | null> = new Array<Uint8Array | null>(shas.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, shas.length) }, async () => {
      while (next < shas.length) {
        const i = next++;
        out[i] = await one(shas[i] ?? '');
      }
    }),
  );
  const blocks = out.filter((b): b is Uint8Array => b !== null);
  return { bytes: concat(blocks), samples: blocks.length, calls, remaining, complete: blocks.length === shas.length };
}
