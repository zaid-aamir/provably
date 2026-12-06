/**
 * The design rules a stylesheet or a component could break without anyone seeing it
 * (docs/design.md). This test reads the source files; it draws nothing.
 *
 *   Colour  tokens.css holds the owner's fifteen colours, exactly, and is the only file with
 *           colour values. Everything else uses var(--c-*), or slate/page at low alpha.
 *   Motion  only transform and opacity are transitioned or animated; loops take var(--loop);
 *           the one prefers-reduced-motion block in motion.css switches all movement off.
 *   Text    every allowed text/background pair reaches WCAG AA (4.5:1).
 *   CSP     style-src 'self': no style="..." strings and no <style> tags in components.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/web');
const STYLES = join(WEB, 'styles');

/** The owner's palette (docs/design.md, "Colours"). */
const PALETTE: Record<string, string> = {
  '--c-page': '#F2F7F7',
  '--c-topbar': '#DCE8E8',
  '--c-surface': '#FFFFFF',
  '--c-text': '#2F3A3A',
  '--c-text-2': '#4F5C5C',
  '--c-text-muted': '#5D6B6B',
  '--c-slate': '#3E4A4A',
  '--c-on-slate': '#F2F7F7',
  '--c-blush': '#F7CBCA',
  '--c-blush-tint': '#FBE3E3',
  '--c-accent': '#A8434C',
  '--c-mist': '#D5E5E5',
  '--c-aqua': '#C2DADC',
  '--c-card-border': '#D8E6E6',
  '--c-warm-grey': '#D8CCCB',
};

/* ---------- reading the files ---------- */

const cssFiles = readdirSync(STYLES)
  .filter((name) => name.endsWith('.css'))
  .sort()
  .map((name) => ({ name, text: readFileSync(join(STYLES, name), 'utf8') }));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Components and helpers, without their comments (comments may talk about colours and styles). */
const codeFiles = sourceFiles(WEB).map((path) => ({
  name: relative(WEB, path).replace(/\\/g, '/'),
  text: readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/.*$/gm, '$1'),
}));

interface Declaration {
  file: string;
  prop: string;
  value: string;
  /** The at-rules and selectors the declaration sits in, outermost first. */
  context: string[];
}

const stripCssComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, ' ');

/** Every "property: value" in a stylesheet. A small reader, enough for the CSS written here. */
function declarations(file: string, css: string): Declaration[] {
  const out: Declaration[] = [];
  const context: string[] = [];
  let buffer = '';
  let quote: string | null = null;
  for (const ch of stripCssComments(css)) {
    if (quote) {
      buffer += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      buffer += ch;
    } else if (ch === '{') {
      context.push(buffer.trim().replace(/\s+/g, ' '));
      buffer = '';
    } else if (ch === '}' || ch === ';') {
      const text = buffer.trim();
      buffer = '';
      const colon = text.indexOf(':');
      if (text !== '' && !text.startsWith('@') && colon > 0) {
        out.push({
          file,
          prop: text.slice(0, colon).trim().toLowerCase(),
          value: text.slice(colon + 1).trim().replace(/\s+/g, ' '),
          context: [...context],
        });
      }
      if (ch === '}') context.pop();
    } else {
      buffer += ch;
    }
  }
  return out;
}

const allDeclarations = cssFiles.flatMap((f) => declarations(f.name, f.text));
const show = (d: Declaration): string => `${d.file}: ${[...d.context, `${d.prop}: ${d.value}`].join(' { ')}`;

/** Split "a 1s, b cubic-bezier(0, 1, 0, 1)" at the commas that are not inside brackets. */
function splitList(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(part.trim());
      part = '';
    } else {
      part += ch;
    }
  }
  parts.push(part.trim());
  return parts;
}

/* ---------- colour ---------- */

const NAMED_COLOURS =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
  'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
  'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
  'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
  'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
  'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
  'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
  'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
  'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
  'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
  'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
  'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
  'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
  'whitesmoke yellow yellowgreen ' +
  // system colours
  'canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder fieldtext highlighttext ' +
  'selecteditem selecteditemtext marktext graytext accentcolor accentcolortext';

const NAMED = NAMED_COLOURS.split(' ').join('|');
/** A colour name as a whole word of a CSS value: not part of var(--c-aqua) or a longer name. */
const NAMED_IN_CSS = new RegExp(`(?<![\\w-])(?:${NAMED})(?![\\w(-])`, 'i');
const HEX = /#[0-9a-f]{3,8}\b/i;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|device-cmyk)\(/gi;
/** The one way to write a see-through colour: slate or page with an alpha. */
const ALLOWED_ALPHA = /^rgb\(var\(--(?:slate|page)-rgb\) ?\/ ?(?:[\d.]+%?|var\(--[\w-]+\))\)/i;

/** What is wrong with the colours in one CSS value, or null. */
function colourProblem(value: string): string | null {
  // Text in quotes and addresses are not colours.
  const v = value.replace(/(["']).*?\1/g, '""').replace(/url\([^)]*\)/gi, 'url()');
  if (HEX.test(v)) return 'a hex colour';
  for (const match of v.matchAll(COLOUR_FUNCTION)) {
    if (!ALLOWED_ALPHA.test(v.slice(match.index))) return `${match[0]}...)`;
  }
  const named = NAMED_IN_CSS.exec(v);
  return named ? `the colour name "${named[0]}"` : null;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

describe('colour tokens', () => {
  const tokens = cssFiles.find((f) => f.name === 'tokens.css')!;
  const tokenDeclarations = declarations(tokens.name, tokens.text);
  const valueOf = (prop: string) => tokenDeclarations.find((d) => d.prop === prop)?.value;

  it('the checker itself catches colours and lets the allowed forms through', () => {
    for (const bad of ['#fff', '1px solid #3E4A4A', 'rgb(62 74 74)', 'rgba(0, 0, 0, 0.2)', 'hsl(180 9% 27%)', 'white', '0 0 0 2px red', 'color-mix(in srgb, var(--c-blush) 50%, transparent)', 'rgb(var(--slate-rgb))']) {
      expect(colourProblem(bad), bad).not.toBeNull();
    }
    for (const fine of ['var(--c-aqua)', '0 1px 2px rgb(var(--slate-rgb) / 0.06)', 'rgb(var(--page-rgb) / 0)', 'transparent', 'currentColor', 'inherit', 'none', 'linear-gradient(to right, rgb(var(--page-rgb) / 0), var(--c-page) 85%)', "'white'", 'white-space', '1px solid var(--c-warm-grey)']) {
      expect(colourProblem(fine), fine).toBeNull();
    }
  });

  it('tokens.css holds exactly the fifteen palette colours, under the names in docs/design.md', () => {
    const hexTokens = Object.fromEntries(
      tokenDeclarations.filter((d) => /^#[0-9a-f]+$/i.test(d.value)).map((d) => [d.prop, d.value.toUpperCase()]),
    );
    expect(hexTokens).toEqual(PALETTE);
    // And no hex colour hides inside another value.
    expect(stripCssComments(tokens.text).match(/#[0-9a-f]{3,8}\b/gi)).toHaveLength(Object.keys(PALETTE).length);
  });

  it('the channel tokens for shadows are slate and page', () => {
    expect(valueOf('--slate-rgb')).toBe(hexToRgb(PALETTE['--c-slate']!).join(' '));
    expect(valueOf('--page-rgb')).toBe(hexToRgb(PALETTE['--c-page']!).join(' '));
  });

  it('every other colour in tokens.css is a palette colour or slate/page at an alpha', () => {
    const problems = tokenDeclarations
      .filter((d) => !(d.prop in PALETTE))
      .flatMap((d) => {
        const problem = colourProblem(d.value);
        return problem ? [`${show(d)}  <- ${problem}`] : [];
      });
    expect(problems).toEqual([]);
  });
});

describe('no colour values outside tokens.css', () => {
  it('stylesheets use only the tokens', () => {
    expect(cssFiles.length).toBeGreaterThan(5);
    const problems = allDeclarations
      .filter((d) => d.file !== 'tokens.css')
      .flatMap((d) => {
        const problem = colourProblem(d.value);
        return problem ? [`${show(d)}  <- ${problem}`] : [];
      });
    expect(problems).toEqual([]);
  });

  it('components hold no colour values', () => {
    expect(codeFiles.length).toBeGreaterThan(10);
    const checks: Array<[string, RegExp]> = [
      // A whole string that is a hex colour: fill="#fff", color: '#3E4A4A'. (Ids like "#main" are not.)
      ['a hex colour', /(["'`])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\1/i],
      ['a colour function', /\b(?:rgba?|hsla?|hwb|oklab|oklch)\(\s*[\d.]/i],
      [
        'a colour name',
        new RegExp(
          `\\b(?:fill|stroke|color|stop-?color|flood-?color|background(?:-?color)?|border(?:-?color)?|outline-?color)\\s*[=:]\\s*\\{?\\s*(["'\`])\\s*(?:${NAMED})\\s*\\1`,
          'i',
        ),
      ],
    ];
    const problems = codeFiles.flatMap((f) =>
      checks.flatMap(([what, pattern]) => {
        const found = pattern.exec(f.text);
        return found ? [`${f.name}: ${what}: ${found[0]}`] : [];
      }),
    );
    expect(problems).toEqual([]);
  });
});

/* ---------- the Content-Security-Policy ---------- */

describe("style-src 'self'", () => {
  it('components have no style strings and no <style> tags', () => {
    const problems = codeFiles.flatMap((f) => {
      const found = /\bstyle=(["'`])[^"'`]|<style[\s>]/.exec(f.text);
      return found ? [`${f.name}: ${found[0]}`] : [];
    });
    expect(problems).toEqual([]);
  });
});

/* ---------- motion ---------- */

const MAY_MOVE = new Set(['transform', 'opacity']);

describe('motion', () => {
  it('transitions list only transform and opacity', () => {
    const transitions = allDeclarations.filter((d) => /^(?:-webkit-)?transition(?:-property)?$/.test(d.prop));
    expect(transitions.length).toBeGreaterThan(5);
    const problems = transitions.filter((d) => {
      const value = d.value.replace(/\s*!important$/i, '');
      // Every item names transform or opacity (or is "none"). An item that names no property
      // at all ("200ms ease") would mean every property, so it fails too.
      return !splitList(value).every((item) => {
        const words = item.split(/\s+/);
        if (d.prop.endsWith('-property')) return words.length === 1 && (MAY_MOVE.has(item) || item === 'none');
        return !words.includes('all') && words.some((word) => MAY_MOVE.has(word) || word === 'none');
      });
    });
    expect(problems.map(show)).toEqual([]);
  });

  it('keyframes change only transform and opacity', () => {
    const inKeyframes = allDeclarations.filter((d) => d.context.some((c) => /^@(?:-webkit-)?keyframes\b/.test(c)));
    expect(inKeyframes.length).toBeGreaterThan(10);
    // (An easing between two keyframes is not a property that moves.)
    const problems = inKeyframes.filter((d) => !MAY_MOVE.has(d.prop) && d.prop !== 'animation-timing-function');
    expect(problems.map(show)).toEqual([]);
  });

  it('loops take var(--loop): the word "infinite" appears only as that token\'s value', () => {
    const uses = allDeclarations.filter((d) => /\binfinite\b/i.test(d.value));
    expect(uses.map(show)).toEqual(['tokens.css: :root { --loop: infinite']);
    const inCode = codeFiles.filter((f) => /iterations\s*:\s*Infinity/.test(f.text)).map((f) => f.name);
    expect(inCode).toEqual([]);
  });

  it('motion.css has the one prefers-reduced-motion block, and it stops every movement', () => {
    const motion = cssFiles.find((f) => f.name === 'motion.css')!;
    expect(stripCssComments(motion.text).match(/prefers-reduced-motion/g)).toHaveLength(1);

    const reduced = declarations(motion.name, motion.text).filter((d) =>
      d.context.some((c) => /^@media \(prefers-reduced-motion: reduce\)$/.test(c)),
    );
    const set = new Map(reduced.map((d) => [d.prop, d.value]));

    // Every distance, scale and angle token in tokens.css ("Motion: distances") is switched off.
    const tokens = cssFiles.find((f) => f.name === 'tokens.css')!;
    const tokenNames = declarations(tokens.name, tokens.text).map((d) => d.prop);
    const distances = tokenNames.slice(tokenNames.indexOf('--rise'));
    expect(distances).toContain('--lift');
    expect(distances).toContain('--loop');
    expect(distances.filter((name) => !set.has(name))).toEqual([]);

    expect(set.get('--loop')).toBe('0');
    expect(set.get('transition-property')).toBe('opacity !important');
  });
});

/* ---------- text contrast ---------- */

/** WCAG 2 relative luminance of a hex colour. */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two palette tokens ("text" means --c-text). */
function contrast(a: string, b: string): number {
  const la = luminance(PALETTE[`--c-${a}`]!);
  const lb = luminance(PALETTE[`--c-${b}`]!);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('contrast of the allowed pairs (docs/design.md)', () => {
  const LIGHT = ['page', 'topbar', 'surface', 'blush', 'blush-tint', 'mist', 'aqua', 'card-border', 'warm-grey'];

  /** Text colour -> the backgrounds it may sit on. */
  const TEXT_ON: Record<string, string[]> = {
    text: LIGHT,
    slate: LIGHT,
    'text-2': ['page', 'topbar', 'surface', 'blush', 'blush-tint', 'mist', 'aqua'],
    'text-muted': ['page', 'surface', 'blush-tint'],
    accent: ['page', 'topbar', 'surface', 'blush-tint', 'mist'],
  };

  type Pair = [colour: string, ground: string];
  const textPairs = Object.entries(TEXT_ON).flatMap(([text, grounds]) => grounds.map((ground): Pair => [text, ground]));
  const onSlatePairs = ['on-slate', 'surface', 'mist', 'blush', 'aqua', 'blush-tint'].map((text): Pair => [text, 'slate']);

  /** Things people must see to use the page: 3:1 against what they touch. */
  const mustSeePairs: Pair[] = [
    // Borders of inputs and outlined buttons (--c-control-border is --c-text-muted).
    ...['page', 'topbar', 'surface', 'mist', 'blush-tint'].map((ground): Pair => ['text-muted', ground]),
    // The branch line and its nodes (--c-rail is --c-slate), and what is drawn on the slate card.
    ...['page', 'surface', 'mist'].map((ground): Pair => ['slate', ground]),
    ['blush', 'slate'],
    ['aqua', 'slate'],
    ['on-slate', 'slate'],
  ];

  it('the formula gives the known answers', () => {
    expect(contrast('surface', 'surface')).toBe(1);
    expect(luminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(luminance('#000000')).toBe(0);
    // #767676 on white is the well-known "just passes AA" grey.
    expect((1 + 0.05) / (luminance('#767676') + 0.05)).toBeCloseTo(4.54, 2);
  });

  it.each([...textPairs, ...onSlatePairs])('%s on %s is at least 4.5:1', (text, ground) => {
    expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(mustSeePairs)('%s against %s is at least 3:1 (things people must see)', (line, ground) => {
    expect(contrast(line, ground)).toBeGreaterThanOrEqual(3);
  });
});
