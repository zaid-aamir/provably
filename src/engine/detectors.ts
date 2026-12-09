/**
 * Detection rules: a TypeScript port of reference/detectors.py.
 *
 *  Tier A = a known AI tool's own signature (identity, trailer, footer, session link, bot author).
 *  Tier B = an explicit human declaration of AI use (ticked disclosure box, "Made with AI", ...).
 *  Tier C = a possible AI agent we cannot verify from public info. Reported, never counted.
 *  AI *review* bots (Bugbot, CodeRabbit, Greptile, Ellipsis, cubic) are not authorship: their
 *  blocks and lines are stripped from PR descriptions before matching.
 *
 * Python regex semantics are kept on purpose (the reference tests were written against them):
 *  - `^`/`$` under re.M mean "after/before \n" only (JS `m` also splits on \r, \u2028, ...).
 *  - `\Z` is the very end of the text (JS `$` without `m`).
 *  - `.` without re.S excludes only \n (JS `.` also excludes \r, \u2028, \u2029).
 *  - `\w`, `\b`, `\d`, `\s` are Unicode-aware in Python 3 (JS versions are ASCII or differ).
 *  - str.splitlines() splits on more than \n.
 * So no JS `m`/`s` flags are used; the helpers below spell those rules out.
 *
 * Porting changes (CLAUDE.md traps):
 *  - No whole-domain identities: Windsurf (`@windsurf.com|@codeium.com`) and Kiro (`@kiro.dev`)
 *    are dropped (humans work there). `kiro-agent` stays.
 *  - PR authors match only when GitHub says the account is a Bot (`__typename: "Bot"`); GraphQL
 *    gives bot logins without "[bot]" ("claude", "Copilot"), and a human can own those names.
 *  - Copilot's coding agent opens PRs as the Bot login "Copilot": matched Bot-only.
 *
 * Pure: ES lib only.
 */
import type { Actor, CommitNode, EvidenceKind, GitActor, PullRequestNode, Tier } from './types';
import { DECLARED_TOOL } from './types';

/* ------------------------------------------------------------------------------------------
 * Python-semantics building blocks (all patterns use the `u` flag)
 * ---------------------------------------------------------------------------------------- */

/** Python 3 `\w` (Unicode letters, digits, underscore). */
const W = '[\\p{L}\\p{N}_]';
/** Python `\b` in front of a word character. */
const B_ = `(?<!${W})`;
/** Python `\b` after a word character. */
const _B = `(?!${W})`;
/**
 * Word end that lets a Markdown underscore follow (`_made with AI_`). Deliberately looser than
 * the reference's `\b` (CLAUDE.md trap: italics break `\b`); used only by two declarations.
 */
const _BI = '(?![\\p{L}\\p{N}])';
/** Python 3 `\s` (str.isspace(): includes \x1c-\x1f and \x85, unlike JS; excludes \uFEFF). */
const SP = '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
/** Python `^` under re.M: start of text or right after "\n". */
const BOL = '(?<![^\\n])';
/** Python `\Z`: the very end of the text. */
const EOS = '(?![\\s\\S])';

/**
 * Python `^\s*LIT` under re.M, written so the backwards look only runs where LIT matched
 * (a leading `^\s*` tried at every position is quadratic on long blank runs in a PR body).
 * Same matches; the match text simply starts at LIT instead of at the line start.
 */
function atLineStartAfterSpace(lit: string): string {
  return `${lit}(?<=(?:^|\\n)${SP}*${lit})`;
}

const rx = (source: string, flags = 'iu') => new RegExp(source, flags);

/* ------------------------------------------------------------------------------------------
 * Tables
 * ---------------------------------------------------------------------------------------- */

/**
 * AI identities, matched against "Name <email>" strings, co-author lines and "<login>[bot]".
 * Deliberately narrow: no bare first names (Claude, Devin, Jules are also human names) and no
 * whole company domains (humans work at anthropic.com, cursor.com, openai.com, windsurf.com,
 * codeium.com, kiro.dev).
 */
const AI_IDENTITIES: ReadonlyArray<readonly [tool: string, re: RegExp]> = [
  ['Claude', rx(`noreply@anthropic\\.com|claude@anthropic\\.com|${B_}claude\\[bot\\]|${B_}209825114\\+claude\\[bot\\]`)],
  ['Copilot', rx(`\\+copilot@users\\.noreply\\.github\\.com|copilot-swe-agent|${B_}copilot@github\\.com`)],
  ['Cursor', rx(`cursoragent@cursor\\.com|${B_}cursor\\[bot\\]`)],
  ['Devin', rx('devin-ai-integration')],
  ['Codex', rx(`${B_}codex <noreply@openai\\.com>|codex@openai\\.com|chatgpt-codex-connector`)],
  ['Gemini', rx('gemini-code-assist\\[bot\\]|google-labs-jules')],
  ['Aider', rx('noreply@aider\\.chat|\\(aider\\) <')],
  ['OpenHands', rx('openhands@all-hands\\.dev|openhands-agent')],
  ['Amp', rx('amp@ampcode\\.com')],
  ['Factory', rx('factory-droid\\[bot\\]|droid@factory\\.ai')],
  // Windsurf: the reference matched whole domains (@windsurf.com|@codeium.com). Dropped until a
  // confirmed bot/no-reply identity is known.
  ['Greptile (applied suggestion)', rx('greptile-apps\\[bot\\]')],
  ['CodeRabbit (applied suggestion)', rx('coderabbitai\\[bot\\]')],
  ['Junie', rx('junie@jetbrains\\.com')],
  // Kiro: the reference also matched the whole @kiro.dev domain. Dropped.
  ['Kiro', rx('kiro-agent')],
];

/**
 * Bot logins (GraphQL, no "[bot]" suffix) that the identity table cannot express. Checked only
 * for `__typename: "Bot"` PR authors. Copilot's coding agent opens PRs as the Bot "Copilot".
 */
const AI_BOT_LOGINS: ReadonlyArray<readonly [tool: string, re: RegExp]> = [['Copilot', rx('^copilot$')]];

/** Tier C: looks like an agent, not verifiable from public info. */
const UNVERIFIED_AGENTS: ReadonlyArray<readonly [tool: string, re: RegExp]> = [
  ['Isaac (Databricks)', rx('no-reply@databricks\\.com|written by isaac')],
  ['vllm-agent', rx('vllm-agent|claw@inferact\\.ai')],
  ['sentry-junior', rx('sentry-junior\\[bot\\]')],
  ['grafana-assistant', rx('grafana-assistant[-\\p{L}\\p{N}_]*\\[bot\\]')],
  ['n8n-assistant', rx('n8n-assistant\\[bot\\]')],
  ['mlflow automated triage', rx('created by \\[?automated triage')],
];

/** Tier A text signatures (commit messages and PR descriptions). */
const TEXT_SIGNATURES: ReadonlyArray<readonly [tool: string, kind: EvidenceKind, re: RegExp]> = [
  ['Claude', 'generated-footer', rx('generated (?:with|by) \\[?claude(?: code)?\\]?')],
  // The reference has `claude\.ai/code/session_|claude\.com/claude-code` as one pattern; split
  // here only so each hit gets the right kind.
  ['Claude', 'session-link', rx('claude\\.ai/code/session_')],
  ['Claude', 'generated-footer', rx('claude\\.com/claude-code')],
  ['Codex', 'session-link', rx('chatgpt\\.com/codex/tasks/')],
  ['Devin', 'session-link', rx('app\\.devin\\.ai/sessions/')],
  ['Cursor', 'session-link', rx('cursor\\.com/(?:background-agent|agents/bc-)')],
  ['Jules', 'session-link', rx('jules\\.google\\.com/task')],
  ['Amp', 'session-link', rx('ampcode\\.com/threads/')],
  ['Aider', 'generated-footer', rx(`${BOL}aider: `)],
  ['Copilot', 'generated-footer', rx('generated (?:with|by) \\[?(?:github )?copilot')],
  ['Gemini', 'generated-footer', rx('generated (?:with|by) \\[?gemini(?:[ -]cli)?\\]?')],
  ['Codex', 'generated-footer', rx('generated (?:with|by) \\[?(?:openai )?codex')],
  ['Cursor', 'generated-footer', rx(`generated (?:with|by) \\[?cursor${_B}`)],
  // December 2026 additions (research: CHAOSS disclosure, World of Code census).
  ['Replit', 'generated-footer', rx(atLineStartAfterSpace('replit-commit-(?:author|session-id|checkpoint-type):'))],
  ...(
    [
      ['Claude', 'claude'],
      ['Codex', 'codex'],
      ['Cursor', 'cursor'],
      ['Devin', 'devin'],
      ['Amp', 'amp'],
      ['Jules', 'jules'],
      ['Copilot', 'copilot'],
    ] as const
  ).map(
    ([tool, word]) =>
      [tool, 'session-link' as const, rx(`${atLineStartAfterSpace(`${word}[-_ ]session(?:[-_ ]id)?:`)}${SP}*[\\p{L}\\p{N}_-]{6,}`)] as const,
  ),
];

/**
 * Tier B explicit declarations (PR descriptions / commit messages). Lookarounds instead of
 * `\b` where Markdown italics would break it (`_Authored by an AI agent_`).
 */
/**
 * Disclosures that AI helped, without saying how much (EvidenceKind 'disclosure'): any other ticked
 * box that says AI was used (not "- [x] I did not use AI"), and "Assisted-by: Claude" /
 * "AI-assisted: yes" lines. A full declaration only when the text also says the AI wrote the code.
 */
const DISCLOSURES: readonly RegExp[] = [
  rx(
    `${atLineStartAfterSpace('[-*] \\[[xX]\\] ')}(?![^\\n]*(?:${B_}not${_B}|${B_}no${_B}|n't${_B}|${B_}without${_B}|${B_}none${_B}|${B_}polic(?:y|ies)${_B}|${B_}guidelines?${_B}|${B_}followed${_B}|${B_}i (?:have )?read${_B}|${B_}agree))[^\\n]*${B_}(?:AI|LLM|Copilot|Claude|ChatGPT|Cursor|Codex|Gemini)${_B}[^\\n]*(?:used|assist|generat|help|wrote|written)`,
  ),
  rx(`${atLineStartAfterSpace('assisted-by:')}${SP}*(?:claude|copilot|cursor|chatgpt|codex|gemini|devin|aider|windsurf|an? (?:llm|ai)${_B})`),
  rx(`${atLineStartAfterSpace('ai-assisted:')}${SP}*(?:yes|true)${_B}`),
];

/** "…was used to write the patch", "generated by Claude", "written with Copilot" (on a line without a negation). */
const WROTE_CODE = rx(
  `^(?![^\\n]*(?:${B_}not${_B}|${B_}no${_B}|n't${_B}|${B_}without${_B}|${B_}never${_B}))[^\\n]*(?:${B_}(?:generated|written|authored|created) (?:by|with|using)${_B}|${B_}(?:write|wrote|writing|implement(?:ed|ing)?|draft(?:ed)?|generate)${_B}[^\\n]{0,30}?${B_}(?:the |this |a )?(?:patch|code|fix|implementation|change|changes|feature|tests?|PR)${_B})`,
  'imu',
);

const DECLARATIONS: readonly RegExp[] = [
  rx(
    `${atLineStartAfterSpace('[-*] \\[[xX]\\] ')}(?:AI assistance was used|I used AI${_B}|I used (?:Claude|Copilot|Cursor|ChatGPT|Codex|Gemini|an? (?:LLM|AI)))`,
  ),
  rx(`(?<![A-Za-z])made with AI${_BI}`),
  rx(`(?<![A-Za-z])(?:authored|generated|written|created) by an? AI agent${_BI}`),
  rx(`${B_}AI[- ]assisted by ${W}+`),
  rx(`${B_}generated by an LLM${_B}`),
  rx(`${B_}written (?:with|using|by) (?:Claude(?: Code)?|Codex|Copilot|Cursor|Gemini|ChatGPT)${_B}`),
  rx(`${B_}authored with Claude Code${_B}`),
  rx(`${B_}generated using Claude${_B}`),
  rx(`\\*\\*Agent:\\*\\*${SP}*(?!none|n/?a|-)${W}`),
  rx(`${B_}Claude (?:Opus|Sonnet|Fable|Haiku) [\\p{Nd}.]+ (?:wrote|for writing|found the issue)`),
];

/** "Co-authored-by:" lines written into text (Python: `^\s*co-authored-by:(.*)$`, re.I|re.M). */
const CO_AUTHOR_LINE = rx(`${atLineStartAfterSpace('co-authored-by:')}([^\\n]*)`, 'giu');

/** AI review-bot summary blocks, up to their closing marker or the end of the text. */
const REVIEW_BLOCKS = rx(
  `<!--${SP}*(CURSOR_SUMMARY|GREPTILE_${W}+|ELLIPSIS_${W}+|This is an auto-generated comment[^>]*)${SP}*-->` +
    `[\\s\\S]*?(?:<!--${SP}*/${SP}*\\1${SP}*-->|<!--${SP}*end of auto-generated comment[^>]*-->|${EOS})`,
  'giu',
);
/** Lines written by AI review bots. */
const REVIEW_LINE = rx('bugbot|coderabbit|greptile|ellipsis\\.dev|cubic\\.dev|copilot reviewed');

/** Python str.splitlines() separators. */
// eslint-disable-next-line no-control-regex -- \x1c-\x1e are line breaks for Python splitlines()
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u;

/* ------------------------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------------------- */

/** One signal found in one place. `snippet` is safe to show (no human email or name). */
export interface Hit {
  tier: Tier;
  /** Tool display name, DECLARED_TOOL for tier B, agent name for tier C. */
  tool: string;
  kind: EvidenceKind;
  snippet: string;
}

/** Python `<!--.*?-->` (re.S) removal, without regex backtracking on unclosed comments. */
function stripHtmlComments(text: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const open = text.indexOf('<!--', pos);
    if (open < 0) break;
    const close = text.indexOf('-->', open + 4);
    if (close < 0) break; // no later opener can have a closer either
    out += text.slice(pos, open);
    pos = close + 3;
  }
  return out + text.slice(pos);
}

/** Python str.splitlines(): no trailing empty element after a final line break. */
function splitLines(text: string): string[] {
  const lines = text.split(LINE_BREAK);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Prepare a PR description: drop review-bot blocks, HTML comments (template hints) and
 * review-bot lines. Port of clean_body().
 */
export function cleanBody(text: string | null | undefined): string {
  let t = (text ?? '').replace(REVIEW_BLOCKS, '');
  t = stripHtmlComments(t);
  return splitLines(t)
    .filter((l) => !REVIEW_LINE.test(l))
    .join('\n');
}

/** "Name <email>" as git shows it; the string the identity table is matched against. */
export function actorString(a: GitActor | null | undefined): string {
  if (!a) return '';
  return `${a.name ?? ''} <${a.email ?? ''}>`;
}

/** A PR author as a bot identity string ("claude[bot]"), or null for anything but a Bot. */
export function botIdentity(a: Actor | null | undefined): string | null {
  if (!a || a.__typename !== 'Bot' || a.login === '') return null;
  return `${a.login}[bot]`;
}

const EMAIL = /[^\s<>()[\]"'`,;:@]+@[^\s<>()[\]"'`,;:@]+\.[^\s<>()[\]"'`,;:@]+/gu;

function isAiAddress(s: string): boolean {
  return AI_IDENTITIES.some(([, r]) => r.test(s)) || UNVERIFIED_AGENTS.some(([, r]) => r.test(s));
}

/** Replace email-like text with "[email]". With keepAi, AI/agent no-reply addresses stay. */
export function redactEmails(text: string, keepAi = false): string {
  return text.replace(EMAIL, (m) => (keepAi && isAiAddress(`<${m}>`) ? m : '[email]'));
}

/** Cut to `max` code points (never splits a surrogate pair). */
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/** Snippet for a text hit: the match, continued to the end of its line, short and redacted. */
function textSnippet(text: string, m: RegExpExecArray): string {
  const end = text.indexOf('\n', m.index);
  const line = text.slice(m.index, end < 0 ? text.length : end).trim();
  const before = m.index > 0 && text[m.index - 1] !== '\n' ? '…' : '';
  return before + clip(redactEmails(line, true), 100);
}

function identityHits(s: string, kind: EvidenceKind): Hit[] {
  const hits: Hit[] = [];
  if (s === '') return hits;
  for (const [tool, r] of AI_IDENTITIES) {
    const m = r.exec(s);
    if (m) hits.push({ tier: 'A', tool, kind, snippet: clip(m[0].trim(), 120) });
  }
  return hits;
}

function unverifiedIdentityHits(subjects: readonly string[]): Hit[] {
  const hits: Hit[] = [];
  for (const [tool, r] of UNVERIFIED_AGENTS) {
    for (const s of subjects) {
      const m = r.exec(s);
      if (m) {
        hits.push({ tier: 'C', tool, kind: 'unverified-agent', snippet: clip(m[0].trim(), 120) });
        break;
      }
    }
  }
  return hits;
}

/* ------------------------------------------------------------------------------------------
 * Detectors
 * ---------------------------------------------------------------------------------------- */

/** Tier A text signatures + tier B declarations + tier C mentions + AI co-author lines. */
export function detectText(text: string): Hit[] {
  const hits: Hit[] = [];
  if (text === '') return hits;
  for (const [tool, kind, r] of TEXT_SIGNATURES) {
    const m = r.exec(text);
    if (m) hits.push({ tier: 'A', tool, kind, snippet: textSnippet(text, m) });
  }
  let declared = false;
  for (const r of DECLARATIONS) {
    const m = r.exec(text);
    if (m) {
      declared = true;
      hits.push({ tier: 'B', tool: DECLARED_TOOL, kind: 'declaration', snippet: textSnippet(text, m) });
    }
  }
  if (!declared) {
    const m = DISCLOSURES.map((r) => r.exec(text)).find((x) => x !== null);
    if (m) {
      // Checkbox lines are template text: only the author's own words can say the AI wrote the code.
      const own = text.replace(/^[ \t]*[-*] \[[ xX]\] [^\n]*$/gm, '');
      hits.push({ tier: 'B', tool: DECLARED_TOOL, kind: WROTE_CODE.test(own) ? 'declaration' : 'disclosure', snippet: textSnippet(text, m) });
    }
  }
  for (const [tool, r] of UNVERIFIED_AGENTS) {
    const m = r.exec(text);
    if (m) hits.push({ tier: 'C', tool, kind: 'unverified-agent', snippet: textSnippet(text, m) });
  }
  for (const m of text.matchAll(CO_AUTHOR_LINE)) {
    hits.push(...identityHits(m[1] ?? '', 'co-author-trailer'));
  }
  return hits;
}

/** A commit: author and committer identities, tier C identities, then the message. */
export function detectCommit(c: Pick<CommitNode, 'author' | 'committer' | 'message'>): Hit[] {
  const author = actorString(c.author);
  const committer = actorString(c.committer);
  return [
    ...identityHits(author, 'commit-author'),
    ...identityHits(committer, 'commit-committer'),
    ...unverifiedIdentityHits([author, committer]),
    ...detectText(c.message),
  ];
}

/** A PR author account. Only Bot accounts can match (a human may own the login "claude"). */
export function detectPrAuthor(author: Actor | null | undefined): Hit[] {
  const id = botIdentity(author);
  if (id === null || !author) return [];
  // The whole "<login>[bot]" is shown: it is a bot account, never a person.
  const hits = identityHits(id, 'pr-author').map((h) => ({ ...h, snippet: id }));
  for (const [tool, r] of AI_BOT_LOGINS) {
    if (r.test(author.login) && !hits.some((h) => h.tool === tool)) {
      hits.push({ tier: 'A', tool, kind: 'pr-author', snippet: id });
    }
  }
  return [...hits, ...unverifiedIdentityHits([id])];
}

/** A PR description, after cleanBody(). */
export function detectPrDescription(body: string | null | undefined): Hit[] {
  return detectText(cleanBody(body));
}

/** Port of detect_pr_meta(): author account + description. */
export function detectPrMeta(pr: Pick<PullRequestNode, 'author' | 'body'>): Hit[] {
  return [...detectPrAuthor(pr.author), ...detectPrDescription(pr.body)];
}
