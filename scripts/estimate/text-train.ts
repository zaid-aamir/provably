/**
 * Training and testing the text model (src/engine/text-model.ts), used by train.ts.
 *
 * Items are commit messages and PR texts with a label: 1 = the item carries tier A/B proof (the
 * proof itself is masked before the model sees it), 0 = an unsigned item from a modern repo with
 * under 5% declared AI. AIDev agent PRs and their commits add positives.
 *
 * Memory: only the masked, normalised strings of the sampled items are held (capped per repo),
 * never the scans; hashing is redone every epoch instead of storing vectors.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  hashedNgrams,
  maskText,
  normaliseText,
  STYLE_IDS,
  styleFeatures,
  toBase64,
  type TextHeadFile,
  type TextKind,
} from '../../src/engine/index';
import { AIDEV_DIR, type AidevCommit, type AidevPr } from './aidev';

export const TEXT_BITS = 16;
/** Uncommon words -> their shape before hashing (TEXT_ABSTRACT=0 to switch off, for comparison). */
export const TEXT_ABSTRACT = process.env.TEXT_ABSTRACT !== '0';

export interface TextItem {
  kind: TextKind;
  /** Masked, normalised text (what the hasher reads) and its style features. */
  norm: string;
  style: number[];
  /** Old-style message signals for the "before" baseline. */
  old: number[];
  label: 0 | 1;
  tool: string | null;
  date: string;
  /** Lines changed and files changed, when known (size-matched test). */
  lines: number | null;
  files: number | null;
  /** Where it came from: an owner name, or "aidev:<owner>". */
  owner: string;
  weight: number;
  /** Multiplies the class-balanced weight (PU experiment: an "unknown" item split between labels). */
  scale?: number;
}

/* ---------- the "before" baseline: the old message signals, per text ---------- */

const BULLET = /^\s*([-*•]|\d+\.)\s+\S/;
const CONVENTIONAL = /^(feat|fix|chore|docs|refactor|test|tests|style|perf|build|ci|revert)(\([^)]*\))?!?:\s/i;
const IMPERATIVE = /^(Add|Adds|Added|Fix|Update|Implement|Refactor|Remove|Improve|Create|Enhance|Introduce|Ensure|Replace|Move|Rename|Simplify|Support)\b/;
const AGENT_WORDS =
  /\b(comprehensive|enhanc(e|es|ed|ing|ement)|robust|streamlin(e|es|ed|ing)|leverag(e|es|ed|ing)|seamless(ly)?|ensur(e|es|ed|ing)|improved?\s+(error handling|readability|maintainability)|for better)\b/i;
const PR_SUMMARY = /^\s*(#{1,4}\s*)?(\*\*)?(summary|overview|what('s| is) changed|changes)(\*\*)?\s*:?\s*$/im;
const PR_TESTS = /^\s*(#{1,4}\s*)?(\*\*)?(test plan|testing|how to test|test(s)? done|verification)(\*\*)?\s*:?\s*$/im;

/** The signals the published model measured per repo, measured on one text instead. */
export function oldSignals(masked: string): number[] {
  const lines = masked.split('\n');
  const subject = (lines[0] ?? '').trim();
  const body = lines.slice(1).filter((l) => l.trim() !== '');
  return [
    body.length > 0 ? 1 : 0,
    body.filter((l) => BULLET.test(l)).length >= 2 ? 1 : 0,
    Math.min(1, Math.log2(1 + body.length) / 5),
    Math.min(1, subject.length / 100),
    CONVENTIONAL.test(subject) ? 1 : 0,
    AGENT_WORDS.test(masked) ? 1 : 0,
    IMPERATIVE.test(subject) ? 1 : 0,
    PR_SUMMARY.test(masked) && PR_TESTS.test(masked) ? 1 : 0,
    Math.min(1, Math.log2(1 + masked.length) / 13),
  ];
}

export function makeItem(
  raw: string,
  kind: TextKind,
  meta: Omit<TextItem, 'kind' | 'norm' | 'style' | 'old' | 'weight'>,
): TextItem | null {
  const masked = maskText(raw, kind);
  if (masked.length < 3) return null;
  return { kind, norm: normaliseText(masked, kind, TEXT_ABSTRACT), style: styleFeatures(masked), old: oldSignals(masked), weight: 1, ...meta };
}

/* ---------- AIDev items (read file by file) ---------- */

export function* aidevItems(): Generator<TextItem> {
  let files: string[];
  try {
    files = readdirSync(AIDEV_DIR).sort();
  } catch {
    return;
  }
  for (const f of files) {
    const lines = readFileSync(join(AIDEV_DIR, f), 'utf8').split('\n').filter((l) => l.trim() !== '');
    for (const l of lines) {
      if (f.startsWith('prs-')) {
        const p = JSON.parse(l) as AidevPr;
        const it = makeItem(`${p.title}\n\n${p.body}`, 'pr', { label: 1, tool: p.tool, date: p.createdAt, lines: null, files: null, owner: `aidev:${p.owner}` });
        if (it) yield it;
      } else if (f.startsWith('commits-')) {
        const c = JSON.parse(l) as AidevCommit;
        const it = makeItem(c.message, 'commit', { label: 1, tool: c.tool, date: '', lines: null, files: null, owner: `aidev:${c.owner}` });
        if (it) yield it;
      }
    }
  }
}

/* ---------- logistic regression on hashed n-grams + dense features (AdaGrad SGD) ---------- */

export interface HeadWeights {
  bias: number;
  w: Float64Array;
  dense: number[];
}

/** Deterministic PRNG (mulberry32) for the shuffles. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FitOptions {
  /** 'text': hashed n-grams + style; 'old': only the old signals (the "before" baseline). */
  features: 'text' | 'old';
  epochs?: number;
  lr?: number;
  l2?: number;
}

/**
 * Class-balanced weights: positives and negatives each carry half; inside the positives AIDev
 * carries at most a third (our own repos are what the site scans).
 */
export function balance(items: TextItem[]): void {
  const pos = items.filter((i) => i.label === 1);
  const neg = items.filter((i) => i.label === 0);
  const aidev = pos.filter((i) => i.owner.startsWith('aidev:'));
  const own = pos.filter((i) => !i.owner.startsWith('aidev:'));
  const half = items.length / 2;
  const aidevShare = own.length === 0 ? 1 : Math.min(1 / 3, aidev.length / pos.length);
  for (const i of neg) i.weight = half / Math.max(1, neg.length);
  for (const i of own) i.weight = (half * (1 - aidevShare)) / Math.max(1, own.length);
  for (const i of aidev) i.weight = (half * aidevShare) / Math.max(1, aidev.length);
  for (const i of items) if (i.scale !== undefined) i.weight *= i.scale;
}

export function denseOf(it: TextItem, opts: FitOptions): number[] {
  return opts.features === 'old' ? it.old : it.style;
}

export function fitHead(items: TextItem[], opts: FitOptions, seed = 7): HeadWeights {
  const epochs = opts.epochs ?? 4;
  const lr = opts.lr ?? 0.3;
  const l2 = opts.l2 ?? 1e-6;
  const dim = 1 << TEXT_BITS;
  const nDense = opts.features === 'old' ? (items[0]?.old.length ?? 0) : STYLE_IDS.length;
  const w = new Float64Array(dim);
  const g2 = new Float64Array(dim).fill(1e-8);
  const dense = new Array<number>(nDense).fill(0);
  const dg2 = new Array<number>(nDense).fill(1e-8);
  let bias = 0;
  let bg2 = 1e-8;
  const order = items.map((_, i) => i);
  const rand = rng(seed);
  const meanWeight = items.reduce((s, i) => s + i.weight, 0) / Math.max(1, items.length);
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = order[i] ?? 0;
      order[i] = order[j] ?? 0;
      order[j] = t;
    }
    for (const k of order) {
      const it = items[k];
      if (!it) continue;
      const idx = opts.features === 'text' ? hashedNgrams(it.norm, TEXT_BITS) : [];
      const val = idx.length > 0 ? 1 / Math.sqrt(idx.length) : 0;
      const d = denseOf(it, opts);
      let z = bias;
      for (const i of idx) z += (w[i] ?? 0) * val;
      for (let q = 0; q < nDense; q++) z += (dense[q] ?? 0) * (d[q] ?? 0);
      const p = 1 / (1 + Math.exp(-z));
      const err = (p - it.label) * (it.weight / meanWeight);
      for (const i of idx) {
        const g = err * val + l2 * (w[i] ?? 0);
        g2[i] = (g2[i] ?? 0) + g * g;
        w[i] = (w[i] ?? 0) - (lr * g) / Math.sqrt(g2[i] ?? 1);
      }
      for (let q = 0; q < nDense; q++) {
        const g = err * (d[q] ?? 0) + l2 * (dense[q] ?? 0);
        dg2[q] = (dg2[q] ?? 0) + g * g;
        dense[q] = (dense[q] ?? 0) - (lr * g) / Math.sqrt(dg2[q] ?? 1);
      }
      bg2 += err * err;
      bias -= (lr * err) / Math.sqrt(bg2);
    }
  }
  return { bias, w, dense };
}

export function headScore(h: HeadWeights, it: Pick<TextItem, 'norm' | 'style' | 'old'>, opts: FitOptions): number {
  const idx = opts.features === 'text' ? hashedNgrams(it.norm, TEXT_BITS) : [];
  const val = idx.length > 0 ? 1 / Math.sqrt(idx.length) : 0;
  const d = opts.features === 'old' ? it.old : it.style;
  let z = h.bias;
  for (const i of idx) z += (h.w[i] ?? 0) * val;
  for (let q = 0; q < h.dense.length; q++) z += (h.dense[q] ?? 0) * (d[q] ?? 0);
  return 1 / (1 + Math.exp(-z));
}

/** int8 export: weights clipped at the 99.9th percentile of |w|, then scaled into -127..127. */
export function exportHead(h: HeadWeights, threshold: number): TextHeadFile {
  const abs = Array.from(h.w, (x) => Math.abs(x)).sort((a, b) => a - b);
  const cap = abs[Math.floor(abs.length * 0.999)] ?? 1;
  const scale = cap > 0 ? cap / 127 : 1;
  const bytes = new Uint8Array(h.w.length);
  for (let i = 0; i < h.w.length; i++) {
    const q = Math.max(-127, Math.min(127, Math.round((h.w[i] ?? 0) / scale)));
    bytes[i] = q < 0 ? q + 256 : q;
  }
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return { bias: r(h.bias), weights: toBase64(bytes), scale: Number(scale.toPrecision(6)), style: h.dense.map(r), threshold: r(threshold) };
}

/* ---------- measures ---------- */

/** ROC AUC (ties count half). */
export function auc(pos: number[], neg: number[]): number {
  if (pos.length === 0 || neg.length === 0) return Number.NaN;
  const all = [...pos.map((s) => [s, 1] as const), ...neg.map((s) => [s, 0] as const)].sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let i = 0;
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]?.[0] === all[i]?.[0]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k]?.[1] === 1) rankSum += avgRank;
    i = j + 1;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

/** Balanced accuracy at a threshold: mean of the share of positives flagged and negatives not. */
export function balancedAt(pos: number[], neg: number[], t: number): { tpr: number; fpr: number; balanced: number } {
  const tpr = pos.length > 0 ? pos.filter((s) => s >= t).length / pos.length : Number.NaN;
  const fpr = neg.length > 0 ? neg.filter((s) => s >= t).length / neg.length : Number.NaN;
  return { tpr, fpr, balanced: (tpr + (1 - fpr)) / 2 };
}
