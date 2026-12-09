import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { textSignals } from '../../src/engine/estimate';
import {
  decodeTextModel,
  fromBase64,
  hashedNgrams,
  maskText,
  normaliseText,
  scoreText,
  STYLE_IDS,
  styleFeatures,
  toBase64,
  type TextModelFile,
} from '../../src/engine/text-model';
import shipped from '../../src/engine/text-model.json';

/** A tiny hand-made model: 2^4 buckets, every weight 0.5, so scores are easy to work out. */
function tinyModel(): TextModelFile {
  const bytes = new Uint8Array(16).fill(5); // 5 * 0.1 = 0.5
  const head = { bias: -1, weights: toBase64(bytes), scale: 0.1, style: STYLE_IDS.map(() => 0), threshold: 0.5 };
  return { version: 1, bits: 4, abstract: false, commit: head, pr: head, rates: { commit: { tpr: 0.8, fpr: 0.2 }, pr: { tpr: 0.8, fpr: 0.2 } } };
}

describe('maskText: proof never reaches the model', () => {
  it('removes AI trailers and footers', () => {
    const text = [
      'Add login form',
      '',
      '- Validate email',
      '',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      '',
      'Co-Authored-By: Claude <noreply@anthropic.com>',
      'Signed-off-by: Sam Doe <sam@example.com>',
    ].join('\n');
    expect(maskText(text, 'commit')).toBe('Add login form\n\n- Validate email');
  });

  it('removes session links, "Initial plan", tool names, bot names and agent branches', () => {
    expect(maskText('Initial plan', 'commit')).toBe('');
    const pr = 'Fix the parser\n\nAsked Claude and Copilot; see claude/fix-parser and copilot[bot].\n\n------\nhttps://chatgpt.com/codex/tasks/task_e_123';
    const out = maskText(pr, 'pr');
    expect(out).not.toMatch(/claude|copilot|codex|chatgpt|\[bot\]|https?:/i);
    expect(out).not.toMatch(/-{3,}\s*$/);
    expect(out.startsWith('Fix the parser')).toBe(true);
  });

  it('removes declarations and HTML comments from PR descriptions', () => {
    const body = '## Summary\nAdds a cache\n<!-- template hint -->\n- [x] AI assistance was used\nMade with AI';
    const out = maskText(body, 'pr');
    expect(out).toBe('## Summary\nAdds a cache');
  });

  it('keeps ordinary human text as it is', () => {
    expect(maskText('Fix off-by-one in pager', 'commit')).toBe('Fix off-by-one in pager');
  });
});

describe('style features and hashing', () => {
  it('names the style of an agent-like PR', () => {
    const v = styleFeatures('## Summary\n- Adds `parseDate`\n- Handles empty input — safely\n\nThis PR adds a cache.');
    const on = STYLE_IDS.filter((_, i) => (v[i] ?? 0) >= 1);
    expect(on).toEqual(expect.arrayContaining(['hasBody', 'headers', 'bullets', 'backticks', 'emDash']));
    expect(on).not.toContain('emoji');
  });

  it('replaces uncommon words by their shape when asked', () => {
    expect(normaliseText('Add parseDate to Scheduler for user_id 42', 'commit', true)).toBe('add §k to §c for §s 00');
    expect(normaliseText('Add parseDate', 'commit', false)).toBe('add parsedate');
  });

  it('hashes deterministically into the bucket range', () => {
    const a = hashedNgrams('add a cache', 10);
    expect(a).toEqual(hashedNgrams('add a cache', 10));
    expect(a.every((i) => i >= 0 && i < 1024)).toBe(true);
    expect(a.length).toBeGreaterThan(0);
  });

  it('round-trips base64', () => {
    const bytes = Uint8Array.from([0, 1, 2, 127, 128, 200, 255]);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
  });
});

describe('scoreText', () => {
  it('gives a fixed input a fixed score', () => {
    const model = decodeTextModel(tinyModel());
    // Every n-gram weighs 0.5 and the vector is L2-normalised: z = -1 + 0.5 * sqrt(n).
    const n = hashedNgrams(normaliseText(maskText('Fix it', 'commit'), 'commit'), 4).length;
    const expected = 1 / (1 + Math.exp(-(-1 + 0.5 * Math.sqrt(n))));
    expect(scoreText(model, 'commit', 'Fix it')).toBeCloseTo(expected, 10);
    expect(scoreText(model, 'commit', 'Fix it')).toBe(scoreText(model, 'commit', 'Fix it'));
  });

  it('ignores masked proof: a signed and an unsigned message score the same', () => {
    const model = decodeTextModel(shipped);
    const plain = 'Add retry to fetch\n\n- Retries 3 times';
    const signed = `${plain}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`;
    expect(scoreText(model, 'commit', signed)).toBe(scoreText(model, 'commit', plain));
  });

  it('the shipped model loads and scores in 0..1', () => {
    const file = shipped as TextModelFile;
    expect(file.version).toBeGreaterThan(0);
    const model = decodeTextModel(file);
    expect(model.commit.weights.length).toBe(2 ** file.bits);
    const p = scoreText(model, 'pr', '## Summary\n- Adds a cache\n\n## Test plan\n- npm test');
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
  });

  it('the shipped model file stays under 1 MB', () => {
    expect(statSync('src/engine/text-model.json').size).toBeLessThan(1024 * 1024);
  });
});

describe('textSignals', () => {
  it('is empty without a model', () => {
    expect(textSignals(null, ['Fix it'], ['Fix it'])).toMatchObject({ commits: null, prs: null });
  });

  it('averages scores and counts flagged texts', () => {
    const model = decodeTextModel(tinyModel());
    const s = textSignals(model, ['Fix it', 'Fix it'], []);
    expect(s.commits).toBeCloseTo(scoreText(model, 'commit', 'Fix it'), 10);
    expect(s.prs).toBeNull();
  });
});

describe('the browser loads the text model lazily', () => {
  it('loadTextModel resolves to the decoded model', async () => {
    const { loadTextModel } = await import('../../src/web/report/text-model');
    const m = await loadTextModel();
    expect(m?.bits).toBe((shipped as TextModelFile).bits);
  }, 30_000); // loading and decoding ~170 KB is slow when every test file runs at once

  it('no web file imports the model JSON statically (it would land in the main bundle)', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk('src/web');
    const offenders = files.filter((f) => /^\s*import[^(]*text-model\.json/m.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
