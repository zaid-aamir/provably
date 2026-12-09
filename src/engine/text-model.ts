/**
 * The text model: how much a commit message or a pull request description reads like an AI
 * agent wrote it. Hashed word and character n-grams plus a few explicit style features, scored
 * by a logistic regression. Pure TypeScript, deterministic, no AI service.
 *
 * Proof is MASKED first (maskText): trailers, "Generated with…" footers, session links, "Initial
 * plan", tool and bot names and agent branch names are removed, so the model cannot just relearn
 * the signatures the detectors already find. It learns the writing, not the signature.
 *
 * Weights live in ./text-model.json (written by scripts/estimate/train.ts), stored as int8 in
 * base64 so the file stays small. The browser loads it lazily (see src/web/report/load.ts); without
 * it the estimate simply has no text signal.
 */
import { cleanBody, detectText } from './detectors';

export type TextKind = 'commit' | 'pr';

/* ========================================================================================
 * Masking
 * ======================================================================================== */

const TRAILER = /^\s*(co-authored-by|signed-off-by|reviewed-by|change-id|generated-by|assisted-by|ai-assisted|session(-id)?|replit-commit-[\w-]+)\s*:/i;
const ROBOT = /\u{1F916}/u;
const GENERATED = /\b(generated|created|written|authored|made|built|co-authored)\s+(with|by|using|via)\b/i;
const INITIAL_PLAN = /^\s*initial plan\s*$/i;
const URL = /\bhttps?:\/\/\S+/gi;
const RULE_LINE = /^\s*([-_*=])\1{2,}\s*$/;
const BRANCH = /\b(claude|copilot|codex|cursor|devin|jules|aider|windsurf|cline|kiro)\/[\w./-]+/gi;
const BOT_NAME = /\b[\w-]+\[bot\]/gi;
const TOOL_NAMES =
  /\b(claude(\s+code)?|anthropic|copilot|cursor(agent)?|codex|openai|chat-?gpt|gpt-?[\d.]+[\w-]*|o\d-mini|devin|jules|gemini|aider|windsurf|codeium|cline|roo\s?code|kiro|opencode|openhands|sweep(ai)?|coderabbit|bugbot|greptile|sonnet|opus|haiku|llm|ai\s+agent|coding\s+agent|agent)\b/gi;

/** Lines that carry an AI signature, a declaration or a trailer are removed. */
export function stripSignatureLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !TRAILER.test(line) && !ROBOT.test(line) && detectText(line).length === 0)
    .join('\n');
}

/**
 * Remove every trace of proof from a text before the model sees it. For PR descriptions, review
 * bot blocks and HTML comments go first (cleanBody). Deterministic; never throws.
 */
export function maskText(text: string, kind: TextKind): string {
  const base = kind === 'pr' ? cleanBody(text) : text;
  const lines = stripSignatureLines(base)
    .split('\n')
    .filter((l) => !GENERATED.test(l) && !INITIAL_PLAN.test(l))
    .map((l) => l.replace(URL, ' ').replace(BRANCH, ' ').replace(BOT_NAME, ' ').replace(TOOL_NAMES, ' ').replace(/[ \t]{2,}/g, ' ').trimEnd());
  // A separator left at the end (e.g. "------" above a removed session link) is residue too.
  while (lines.length > 0 && (lines[lines.length - 1] === '' || RULE_LINE.test(lines[lines.length - 1] ?? ''))) lines.pop();
  return lines.join('\n').trim();
}

/* ========================================================================================
 * Style features (explicit, named) and hashed n-grams
 * ======================================================================================== */

export const STYLE_IDS = [
  'hasBody',
  'lines',
  'length',
  'headers',
  'bullets',
  'emoji',
  'emDash',
  'curlyQuotes',
  'backticks',
  'thisPrOpener',
  'bold',
  'checkbox',
  'conventional',
  'periodEnd',
  'labelLines',
] as const;
export type StyleId = (typeof STYLE_IDS)[number];

const HEADER = /^\s*#{1,4}\s+\S/m;
const BULLET = /^\s*([-*•]|\d+\.)\s+\S/;
const EMOJI = /\p{Extended_Pictographic}/u;
const THIS_PR = /^\s*(this|the)\s+(pr|pull request|commit|change|patch|mr)\b/i;
const CONVENTIONAL = /^(feat|fix|chore|docs|refactor|test|tests|style|perf|build|ci|revert)(\([^)]*\))?!?:\s/i;
const LABEL_LINE = /^\s*(\*\*)?[A-Z][\w ]{2,24}:(\*\*)?\s*$/m;

/** Explicit style features of an already-masked text, each roughly 0..1. */
export function styleFeatures(masked: string): number[] {
  const all = masked.split('\n');
  const nonEmpty = all.filter((l) => l.trim() !== '');
  const subject = (nonEmpty[0] ?? '').trim();
  const body = nonEmpty.slice(1);
  const v: Record<StyleId, number> = {
    hasBody: body.length > 0 ? 1 : 0,
    lines: Math.min(1, Math.log2(1 + nonEmpty.length) / 6),
    length: Math.min(1, Math.log2(1 + masked.length) / 13),
    headers: HEADER.test(masked) ? 1 : 0,
    bullets: nonEmpty.filter((l) => BULLET.test(l)).length >= 2 ? 1 : 0,
    emoji: EMOJI.test(masked) ? 1 : 0,
    emDash: masked.includes('—') ? 1 : 0,
    curlyQuotes: /[‘’“”]/.test(masked) ? 1 : 0,
    backticks: masked.includes('`') ? 1 : 0,
    thisPrOpener: THIS_PR.test(masked) ? 1 : 0,
    bold: masked.includes('**') ? 1 : 0,
    checkbox: /^\s*[-*]\s+\[[ xX]\]/m.test(masked) ? 1 : 0,
    conventional: CONVENTIONAL.test(subject) ? 1 : 0,
    periodEnd: subject.endsWith('.') ? 1 : 0,
    labelLines: LABEL_LINE.test(masked) ? 1 : 0,
  };
  return STYLE_IDS.map((id) => v[id]);
}

/** Longest text the model reads (characters); the rest is ignored, for speed. */
export const MAX_TEXT_CHARS: Readonly<Record<TextKind, number>> = { commit: 600, pr: 1500 };

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnvString(seed: number, s: string): number {
  let h = seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/**
 * Common words the model may read as words. Every other word becomes its SHAPE (§w short word,
 * §l long word, §c Capitalised, §k camelCase, §s snake_case, §a ALLCAPS), so the model learns
 * how a text is written, not what the project is about (topics differ between any two repos
 * and would not carry over to a repo it has never seen).
 */
const COMMON_WORDS = new Set(
  (
    'a about above across add added adding adds after again against all allow allows also always an and any are as at ' +
    'avoid back be because been before being below better between both breaking bug bugs build bump but by call calls can ' +
    'case cases change changed changes changing check checks clean cleanup code comment comments config could create ' +
    'created creates current default dependency dependencies deprecated description details do docs does done down during ' +
    'each edge enable enabled enhance enhanced enhancement enhancements ensure ensures ensuring error errors example existing ' +
    'extract feat feature features file files first fix fixed fixes fixing for from full function functionality further ' +
    'get handle handling has have help here how however i if implement implementation implemented improve improved improvement ' +
    'improvements in include includes including initial instead into is issue issues it its just key leverage logic make ' +
    'makes merge message missing more move moved multiple must need needed new no not now of on once one only or other our ' +
    'out over overview pass per pr properly provide provides pull refactor refactored related release remove removed removes ' +
    'rename renamed replace request required resolve resolves robust run same see seamless separate set should simplify since ' +
    'so some streamline summary support supported test tested testing tests than that the their them then there these they ' +
    'this those through to too type unit unused up update updated updates updating use used uses using validation verify ' +
    'version via was we were what when where which while will with without work works would wip you your comprehensive ' +
    'additionally ensures properly correctly behavior behaviour logic tweak typo minor small quick try maybe still revert ' +
    'readme lint format formatting style perf ci chore fixup todo nit cleanup misc stuff thing things ok okay yes'
  ).split(' '),
);

function wordShape(w: string): string {
  if (COMMON_WORDS.has(w.toLowerCase())) return w.toLowerCase();
  if (w.includes('_')) return '§s';
  if (/[a-z][A-Z]/.test(w)) return '§k';
  if (w.length >= 2 && w === w.toUpperCase() && /[A-Z]/.test(w)) return '§a';
  if (/^[A-Z]/.test(w)) return '§c';
  return w.length <= 4 ? '§w' : '§l';
}

/**
 * Cut to the kind's limit; with `abstract`, uncommon words become their shape (see COMMON_WORDS);
 * then lower case, digits -> 0, runs of spaces/tabs -> one space.
 */
export function normaliseText(masked: string, kind: TextKind, abstract = false): string {
  const cut = masked.slice(0, MAX_TEXT_CHARS[kind]);
  return (abstract ? cut.replace(/[A-Za-z][A-Za-z0-9_]*/g, wordShape) : cut)
    .toLowerCase()
    .replace(/\d/g, '0')
    .replace(/[ \t]+/g, ' ');
}

const WORD = /[a-z0-9_]+|[^\sa-z0-9_]/g;

/**
 * Hashed n-gram indices of a normalised text (with repeats): word unigrams and bigrams, and
 * character 3-, 4- and 5-grams. Every index is in [0, 2^bits).
 */
export function hashedNgrams(norm: string, bits: number): number[] {
  const mask = (1 << bits) - 1;
  const out: number[] = [];
  const words = norm.match(WORD) ?? [];
  const seedW = fnvString(FNV_OFFSET, 'w|');
  const seedB = fnvString(FNV_OFFSET, 'b|');
  let prev = '';
  for (const w of words) {
    out.push(fnvString(seedW, w) & mask);
    if (prev !== '') out.push(fnvString(fnvString(seedB, prev), ` ${w}`) & mask);
    prev = w;
  }
  const seedC = fnvString(FNV_OFFSET, 'c|');
  const n = norm.length;
  for (let i = 0; i + 3 <= n; i++) {
    let h = seedC;
    for (let j = 0; j < 5 && i + j < n; j++) {
      h ^= norm.charCodeAt(i + j);
      h = Math.imul(h, FNV_PRIME);
      if (j >= 2) out.push(((h >>> 0) ^ j) & mask);
    }
  }
  return out;
}

/** What the model multiplies: hashed indices (each worth `value`) and the style features. */
export interface TextVector {
  indices: number[];
  value: number;
  style: number[];
}

export function textVector(raw: string, kind: TextKind, bits: number, abstract = false): TextVector {
  const masked = maskText(raw, kind);
  const indices = hashedNgrams(normaliseText(masked, kind, abstract), bits);
  return { indices, value: indices.length > 0 ? 1 / Math.sqrt(indices.length) : 0, style: styleFeatures(masked) };
}

/* ========================================================================================
 * The model
 * ======================================================================================== */

/** One head (commit messages or PR descriptions) as stored in text-model.json. */
export interface TextHeadFile {
  bias: number;
  /** int8 weights in base64; weight = byte * scale. */
  weights: string;
  scale: number;
  style: number[];
  /** Score at or above which a text counts as "reads like an agent" (chosen on training data). */
  threshold: number;
}

export interface TextModelFile {
  version: number;
  bits: number;
  /** Uncommon words replaced by their shape before hashing (see normaliseText). */
  abstract?: boolean;
  commit: TextHeadFile;
  pr: TextHeadFile;
  /** Measured on held-out repos: share of agent texts flagged (tpr) and of human texts (fpr). */
  rates: Record<TextKind, { tpr: number; fpr: number }>;
}

export interface TextHead {
  bias: number;
  weights: Float32Array;
  style: number[];
  threshold: number;
}

export interface TextModel {
  version: number;
  bits: number;
  abstract: boolean;
  commit: TextHead;
  pr: TextHead;
  rates: Record<TextKind, { tpr: number; fpr: number }>;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 -> bytes (the engine has no atob: ES lib only). */
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buf = 0;
  let bitsHeld = 0;
  let o = 0;
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch);
    bitsHeld += 6;
    if (bitsHeld >= 8) {
      bitsHeld -= 8;
      out[o++] = (buf >> bitsHeld) & 0xff;
    }
  }
  return out.subarray(0, o);
}

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] ?? '';
    out += B64[(n >> 12) & 63] ?? '';
    out += i + 1 < bytes.length ? (B64[(n >> 6) & 63] ?? '') : '=';
    out += i + 2 < bytes.length ? (B64[n & 63] ?? '') : '=';
  }
  return out;
}

function decodeHead(h: TextHeadFile, bits: number): TextHead {
  const bytes = fromBase64(h.weights);
  const weights = new Float32Array(1 << bits);
  for (let i = 0; i < weights.length && i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    weights[i] = (b > 127 ? b - 256 : b) * h.scale;
  }
  return { bias: h.bias, weights, style: h.style, threshold: h.threshold };
}

export function decodeTextModel(file: TextModelFile): TextModel {
  return {
    version: file.version,
    bits: file.bits,
    abstract: file.abstract === true,
    commit: decodeHead(file.commit, file.bits),
    pr: decodeHead(file.pr, file.bits),
    rates: file.rates,
  };
}

/** Log-odds of one vector under one head. */
export function headLogit(head: Pick<TextHead, 'bias' | 'weights' | 'style'>, v: TextVector): number {
  let z = head.bias;
  for (const i of v.indices) z += (head.weights[i] ?? 0) * v.value;
  for (let k = 0; k < v.style.length; k++) z += (head.style[k] ?? 0) * (v.style[k] ?? 0);
  return z;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Chance (0..1) that an agent wrote this text, judged on its writing alone (proof masked). */
export function scoreText(model: TextModel, kind: TextKind, raw: string): number {
  return sigmoid(headLogit(model[kind], textVector(raw, kind, model.bits, model.abstract)));
}
