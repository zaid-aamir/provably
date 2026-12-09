/**
 * Round 2, step 5: structural code signals from a real parser (tree-sitter, WASM), measured on the
 * code corpus (scripts/estimate/code-corpus.ts). Offline first: these go into the browser only if
 * they improve held-out results (then the parser would load on Deep/Max scans only).
 *
 * Per sampled diff (its added TypeScript / JavaScript / Python code), then per repo as RECENT half
 * minus the repo's OWN OLDER half (never fixed thresholds):
 *   fnLines       mean lines per function
 *   nesting       mean deepest block nesting inside functions
 *   control       if / loop / try / switch per 100 lines
 *   tryShare      try blocks per function
 *   shapeRepeat   share of functions whose shape (statement kinds in order) repeats in another file
 *   comments      comment lines per 100 lines
 *   commentGap    spread of the gaps between comments (low = a comment every few lines, like clockwork)
 *   docShare      share of functions with a docstring / doc comment
 *   docUniform    share of docstrings in one template (Args:/Returns:/@param, capitalised, full stop)
 *   placeholder   placeholder comments per 100 lines ("Add your logic here", "TODO: implement", ...)
 *   textbook      share of comments that restate the next line ("# increment the counter" over i += 1)
 */
import { readFileSync } from 'node:fs';
import Parser from 'web-tree-sitter';
import type { CorpusLang, CorpusSample } from './code-corpus';

export const STRUCT_IDS = ['fnLines', 'nesting', 'control', 'tryShare', 'shapeRepeat', 'comments', 'commentGap', 'docShare', 'docUniform', 'placeholder', 'textbook'] as const;
export type StructId = (typeof STRUCT_IDS)[number];
export type StructValues = Record<StructId, number | null>;

let parsers: Record<CorpusLang, Parser> | null = null;

export async function loadParsers(): Promise<Record<CorpusLang, Parser>> {
  if (parsers) return parsers;
  await Parser.init();
  const dir = 'node_modules/tree-sitter-wasms/out';
  const mk = async (file: string) => {
    const p = new Parser();
    p.setLanguage(await Parser.Language.load(readFileSync(`${dir}/${file}`)));
    return p;
  };
  parsers = { ts: await mk('tree-sitter-tsx.wasm'), js: await mk('tree-sitter-javascript.wasm'), py: await mk('tree-sitter-python.wasm') };
  return parsers;
}

const FN = new Set(['function_definition', 'function_declaration', 'method_definition', 'function_expression', 'arrow_function', 'generator_function_declaration']);
const BLOCK = new Set(['block', 'statement_block']);
const CONTROL = new Set(['if_statement', 'for_statement', 'for_in_statement', 'while_statement', 'do_statement', 'try_statement', 'switch_statement', 'match_statement', 'with_statement', 'elif_clause', 'conditional_expression']);
const PLACEHOLDER = /add your (own )?(logic|code|implementation)|your (code|logic) (goes )?here|todo:?\s*(implement|add|fill)|implement (this|me|the logic)|placeholder (implementation|logic)|\.\.\.\s*(rest|existing) (of|code)|replace (this|with (your|actual|real))/i;
const DOC_TEMPLATE = /^\s*(Args|Arguments|Returns|Raises|Parameters|Yields)\s*:|@param\b|@returns?\b|:param\s|:return:/m;
const WORD = /[a-z]{3,}/g;
const STOP = new Set('the and for this that with from into then else return returns value values function method data when will should'.split(' '));

interface Acc {
  lines: number;
  fns: number;
  fnLines: number;
  nesting: number;
  control: number;
  tries: number;
  shapes: Array<{ file: string; shape: string }>;
  commentLines: number[];
  comments: number;
  docs: number;
  docTemplated: number;
  placeholder: number;
  textbook: number;
}

const emptyAcc = (): Acc => ({ lines: 0, fns: 0, fnLines: 0, nesting: 0, control: 0, tries: 0, shapes: [], commentLines: [], comments: 0, docs: 0, docTemplated: 0, placeholder: 0, textbook: 0 });

function words(s: string): Set<string> {
  return new Set((s.toLowerCase().match(WORD) ?? []).filter((w) => !STOP.has(w)));
}

/** Does this comment mostly restate the code line under it? */
function restates(comment: string, next: string): boolean {
  const c = words(comment.replace(/^\s*(#|\/\/|\/\*+|\*)\s*/, ''));
  if (c.size < 2) return false;
  const n = words(next.replace(/[^A-Za-z]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'));
  let hit = 0;
  for (const w of c) if (n.has(w) || [...n].some((x) => x.startsWith(w.slice(0, 4)))) hit++;
  return hit / c.size >= 0.6;
}

function docOf(fn: Parser.SyntaxNode, lang: CorpusLang): string | null {
  if (lang === 'py') {
    const body = fn.childForFieldName('body');
    const first = body?.namedChild(0);
    if (first?.type === 'expression_statement' && first.namedChild(0)?.type === 'string') return first.text;
    return null;
  }
  let prev = fn.previousNamedSibling;
  if (!prev && fn.parent && (fn.parent.type === 'export_statement' || fn.parent.type === 'variable_declarator' || fn.parent.type === 'lexical_declaration')) {
    prev = fn.parent.previousNamedSibling ?? fn.parent.parent?.previousNamedSibling ?? null;
  }
  return prev?.type === 'comment' && prev.text.startsWith('/**') ? prev.text : null;
}

function maxDepth(node: Parser.SyntaxNode, depth = 0): number {
  let best = depth;
  for (const c of node.namedChildren) {
    if (FN.has(c.type)) continue; // nested functions are measured on their own
    best = Math.max(best, maxDepth(c, BLOCK.has(c.type) ? depth + 1 : depth));
  }
  return best;
}

function measureFile(acc: Acc, file: string, code: string, lang: CorpusLang, parser: Parser): void {
  const tree = parser.parse(code);
  const lines = code.split('\n');
  acc.lines += lines.filter((l) => l.trim() !== '').length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? '';
    const isComment = lang === 'py' ? /^\s*#/.test(l) : /^\s*(\/\/|\/\*|\*)/.test(l);
    if (!isComment) continue;
    acc.comments++;
    acc.commentLines.push(acc.lines);
    if (PLACEHOLDER.test(l)) acc.placeholder++;
    const next = lines.slice(i + 1).find((x) => x.trim() !== '' && !(lang === 'py' ? /^\s*#/.test(x) : /^\s*(\/\/|\/\*|\*)/.test(x)));
    if (next !== undefined && restates(l, next)) acc.textbook++;
  }
  const stack: Parser.SyntaxNode[] = [tree.rootNode];
  while (stack.length > 0) {
    const n = stack.pop() as Parser.SyntaxNode;
    if (CONTROL.has(n.type)) acc.control++;
    if (n.type === 'try_statement') acc.tries++;
    if (FN.has(n.type) && !n.hasError) {
      const body = n.childForFieldName('body');
      const span = n.endPosition.row - n.startPosition.row + 1;
      if (body && BLOCK.has(body.type) && span >= 3) {
        acc.fns++;
        acc.fnLines += span;
        acc.nesting += maxDepth(body);
        acc.shapes.push({ file, shape: body.namedChildren.map((c) => c.type).join(',') });
        const doc = docOf(n, lang);
        if (doc) {
          acc.docs++;
          const firstLine = doc.replace(/^[\s/*"']+/, '').split('\n')[0] ?? '';
          if (DOC_TEMPLATE.test(doc) || (/^[A-Z]/.test(firstLine) && /\.\s*$/.test(firstLine.trim()))) acc.docTemplated++;
        }
      }
    }
    for (const c of n.namedChildren) stack.push(c);
  }
  tree.delete();
}

function finish(acc: Acc): StructValues {
  const per100 = (x: number) => (acc.lines >= 40 ? (100 * x) / acc.lines : null);
  const perFn = (x: number) => (acc.fns >= 4 ? x / acc.fns : null);
  // Shapes repeated in ANOTHER file (with at least 3 statements, so trivial bodies do not count).
  const real = acc.shapes.filter((s) => s.shape.split(',').length >= 3);
  const filesOf = new Map<string, Set<string>>();
  for (const s of real) {
    const set = filesOf.get(s.shape) ?? new Set<string>();
    set.add(s.file);
    filesOf.set(s.shape, set);
  }
  const repeated = real.filter((s) => (filesOf.get(s.shape)?.size ?? 0) >= 2).length;
  const gaps = acc.commentLines.slice(1).map((x, i) => x - (acc.commentLines[i] ?? 0)).filter((g) => g > 1);
  const gm = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
  const gsd = Math.sqrt(gaps.reduce((a, b) => a + (b - gm) ** 2, 0) / Math.max(1, gaps.length));
  return {
    fnLines: perFn(acc.fnLines),
    nesting: perFn(acc.nesting),
    control: per100(acc.control),
    tryShare: perFn(acc.tries),
    shapeRepeat: real.length >= 6 ? repeated / real.length : null,
    comments: per100(acc.comments),
    commentGap: gaps.length >= 5 && gm > 0 ? gsd / gm : null,
    docShare: perFn(acc.docs),
    docUniform: acc.docs >= 3 ? acc.docTemplated / acc.docs : null,
    placeholder: per100(acc.placeholder),
    textbook: acc.comments >= 5 ? acc.textbook / acc.comments : null,
  };
}

/** One period's values (its samples pooled, so small diffs still add up). */
export async function measureSamples(samples: readonly CorpusSample[]): Promise<StructValues> {
  const p = await loadParsers();
  const acc = emptyAcc();
  for (const s of samples) for (const f of s.files) measureFile(acc, `${s.sha}:${f.path}`, f.added, f.lang, p[f.lang]);
  return finish(acc);
}

/**
 * Repo signals: the newer half of the samples minus the older half (dates sorted), per measure.
 * Null when either half cannot be measured.
 */
export async function repoStructure(samples: readonly CorpusSample[]): Promise<{ recent: StructValues; older: StructValues; change: StructValues; samples: number }> {
  const sorted = [...samples].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const half = Math.floor(sorted.length / 2);
  const older = await measureSamples(sorted.slice(0, half));
  const recent = await measureSamples(sorted.slice(half));
  const change = {} as StructValues;
  for (const id of STRUCT_IDS) {
    const a = recent[id];
    const b = older[id];
    change[id] = a === null || b === null ? null : a - b;
  }
  return { recent, older, change, samples: sorted.length };
}
