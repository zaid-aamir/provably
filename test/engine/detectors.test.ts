import { describe, expect, it } from 'vitest';
import {
  cleanBody,
  detectCommit,
  detectPrAuthor,
  detectPrDescription,
  detectText,
  redactEmails,
  type Hit,
} from '../../src/engine/detectors';
import type { Actor, GitActor } from '../../src/engine/types';

const actor = (name: string, email: string): GitActor => ({ name, email, user: null });
const JANE = actor('Jane', 'jane@x.org');
const GH = actor('GitHub', 'noreply@github.com');
const commit = (message: string, author: GitActor = JANE, committer: GitActor = GH) =>
  detectCommit({ message, author, committer });
const user = (login: string): Actor => ({ __typename: 'User', login });
const bot = (login: string): Actor => ({ __typename: 'Bot', login });

/** Sorted distinct "tier:tool" pairs, like tiers() in reference/test_detectors.py. */
const tiers = (hits: Hit[]) => [...new Set(hits.map((h) => `${h.tier}:${h.tool}`))].sort();

describe('tier A identities', () => {
  it.each([
    ['Claude', 'x\n\nCo-Authored-By: Claude <noreply@anthropic.com>'],
    ['Cursor', 'x\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>'],
    ['Codex', 'x\n\nCo-authored-by: Codex <noreply@openai.com>'],
    ['Copilot', 'x\n\nCo-authored-by: copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>'],
    ['Aider', 'x\n\nCo-authored-by: Jane (aider) <jane@x.org>'],
    ['Kiro', 'x\n\nCo-authored-by: kiro-agent <kiro-agent@users.noreply.github.com>'],
  ])('%s co-author trailer', (tool, msg) => {
    const hits = commit(msg);
    expect(tiers(hits)).toEqual([`A:${tool}`]);
    expect(hits[0]?.kind).toBe('co-author-trailer');
  });

  it('commit author and committer identities have their own kinds', () => {
    const devin = actor('Devin AI', '158243242+devin-ai-integration[bot]@users.noreply.github.com');
    expect(commit('x', devin).map((h) => h.kind)).toEqual(['commit-author']);
    expect(commit('x', JANE, devin).map((h) => h.kind)).toEqual(['commit-committer']);
  });

  it('identity snippets show only the matched AI identity, never the human part', () => {
    const [hit] = commit('x\n\nCo-authored-by: Jane Doe (aider) <jane@x.org>');
    expect(hit?.snippet).toBe('(aider) <');
    const [c] = commit('x\n\nCo-authored-by: Claude <noreply@anthropic.com>');
    expect(c?.snippet).toBe('noreply@anthropic.com');
  });
});

describe('trap: human names and company domains are not AI identities', () => {
  it.each([
    ['human named Claude', actor('Claude Dupont', 'claude.dupont@gmail.com')],
    ['human named Devin', actor('Devin Smith', 'devin@smith.dev')],
    ['human named Jules', actor('Jules Verne', 'jules@verne.fr')],
    ['human at anthropic.com', actor('Sam Attard', 'sattard@anthropic.com')],
    ['human at cursor.com', actor('Ana', 'ana@cursor.com')],
    ['human at openai.com', actor('Lee', 'lee@openai.com')],
    ['human at windsurf.com', actor('Windy', 'windy@windsurf.com')],
    ['human at codeium.com', actor('Cody', 'cody@codeium.com')],
    ['human at kiro.dev', actor('Kim Lee', 'kim@kiro.dev')],
    ['human called Claude at anthropic.com', actor('Claude', 'claude.smith@anthropic.com')],
  ])('%s: no hit as author, committer or co-author', (_label, a) => {
    expect(commit('fix', a)).toEqual([]);
    expect(commit('fix', JANE, a)).toEqual([]);
    expect(commit(`fix\n\nCo-authored-by: ${a.name ?? ''} <${a.email ?? ''}>`)).toEqual([]);
  });

  it('Python \\b is Unicode-aware: a letter before claude[bot] blocks the match', () => {
    expect(commit('x\n\nCo-authored-by: xclaude[bot] <a@b.c>')).toEqual([]);
    expect(commit('x\n\nCo-authored-by: éclaude[bot] <a@b.c>')).toEqual([]);
    expect(tiers(commit('x\n\nCo-authored-by: claude[bot] <a@b.c>'))).toEqual(['A:Claude']);
  });
});

describe('trap: PR authors match only Bot accounts', () => {
  it.each([
    ['claude', 'Claude'],
    ['Copilot', 'Copilot'],
    ['copilot-swe-agent', 'Copilot'],
    ['devin-ai-integration', 'Devin'],
    ['cursor', 'Cursor'],
    ['chatgpt-codex-connector', 'Codex'],
    ['google-labs-jules', 'Gemini'],
  ])('Bot %s -> %s', (login, tool) => {
    const hits = detectPrAuthor(bot(login));
    expect(tiers(hits)).toEqual([`A:${tool}`]);
    expect(hits[0]?.kind).toBe('pr-author');
    expect(hits[0]?.snippet).toMatch(/\[bot\]$/);
  });

  it.each(['claude', 'copilot', 'Copilot', 'devin-ai-integration', 'copilot-swe-agent'])(
    'a human User named %s is never an AI author',
    (login) => {
      expect(detectPrAuthor(user(login))).toEqual([]);
      expect(detectPrAuthor({ __typename: 'Organization', login })).toEqual([]);
    },
  );

  it('ordinary bots and ghost accounts are not AI authors', () => {
    expect(detectPrAuthor(bot('dependabot'))).toEqual([]);
    expect(detectPrAuthor(bot('renovate'))).toEqual([]);
    expect(detectPrAuthor(null)).toEqual([]);
  });

  it('tier C bot authors are reported as unverified', () => {
    expect(tiers(detectPrAuthor(bot('sentry-junior')))).toEqual(['C:sentry-junior']);
    expect(detectPrAuthor(user('sentry-junior'))).toEqual([]);
  });
});

describe('trap: AI review bots are review, not authorship', () => {
  it.each([
    [
      'Cursor Bugbot block',
      'Fix.\n<!-- CURSOR_SUMMARY -->\n> Generated with [Claude Code]\n<!-- /CURSOR_SUMMARY -->',
    ],
    [
      'CodeRabbit block',
      'Fix.\n<!-- This is an auto-generated comment: release notes by coderabbit.ai -->\n## Summary\nMade with AI\n<!-- end of auto-generated comment: release notes by coderabbit.ai -->',
    ],
    ['Greptile block', 'Fix.\n<!-- GREPTILE_SUMMARY -->\nGenerated by Claude\n<!-- /GREPTILE_SUMMARY -->'],
    ['Ellipsis block', 'Fix.\n<!-- ELLIPSIS_HIDDEN -->\nGenerated with Claude Code\n<!-- /ELLIPSIS_HIDDEN -->'],
    ['unclosed block runs to the end (Python \\Z)', 'Fix.\n<!-- CURSOR_SUMMARY -->\nGenerated with [Claude Code]\nMade with AI'],
    ['cubic line', 'Fix.\nSummary by cubic: generated with Claude Code (https://cubic.dev)'],
    ['Copilot review line', 'Copilot reviewed 3 files. Generated with Copilot'],
  ])('%s', (_label, body) => {
    expect(detectPrDescription(body)).toEqual([]);
  });

  it('the block marker is case-insensitive and the closing tag must name the same block', () => {
    expect(cleanBody('a\n<!-- cursor_summary -->\nx\n<!-- /CURSOR_SUMMARY -->\nb')).toBe('a\n\nb');
    // A mismatched closer does not end the block, so it runs to the end.
    expect(cleanBody('a\n<!-- CURSOR_SUMMARY -->\nx\n<!-- /GREPTILE_X -->\nb')).toBe('a');
  });

  it('text outside review blocks still counts', () => {
    const body = 'Generated with [Claude Code]\n<!-- CURSOR_SUMMARY -->\nsummary\n<!-- /CURSOR_SUMMARY -->';
    expect(tiers(detectPrDescription(body))).toEqual(['A:Claude']);
  });
});

describe('trap: unticked template text and HTML comments', () => {
  it.each([
    '- [ ] I used AI to... [fill here]\n- [ ] I did not use AI',
    '- [ ] AI assistance was used',
    '- [x] I have followed the AI contribution policy, including any code generated with AI assistance.',
    'Please self-review, especially if it was generated with AI.',
    '<!-- If you used Claude Code, add: Generated with [Claude Code] -->',
    '<!--\n- [x] AI assistance was used\n-->',
    '- [x] No.',
    '**Agent:** none',
    '**Agent:** N/A',
    '**Agent:** -',
  ])('%j -> no hit', (body) => {
    expect(detectPrDescription(body)).toEqual([]);
  });

  it('an unclosed HTML comment is left alone (Python needs a closing -->)', () => {
    expect(cleanBody('a <!-- b')).toBe('a <!-- b');
    expect(cleanBody('a <!-- b --> c <!-- d')).toBe('a  c <!-- d');
  });

  it('ticked boxes count, also indented and with *', () => {
    expect(tiers(detectPrDescription('Intro\n  * [X] I used Claude for tests'))).toEqual(['B:declared']);
    expect(tiers(detectPrDescription('Intro\n\n\n- [x] AI assistance was used'))).toEqual(['B:declared']);
  });
});

describe('trap: Markdown italics break \\b', () => {
  it.each(['_Authored by an AI agent on behalf of a maintainer_', '*Made with AI*', '_made with AI_', '__Generated by an AI agent__'])(
    '%j is a declaration',
    (body) => {
      expect(tiers(detectPrDescription(body))).toEqual(['B:declared']);
    },
  );

  it('the lookbehind still rejects a letter right before', () => {
    expect(detectPrDescription('homemade with AI')).toEqual([]);
  });
});

describe('Python regex semantics', () => {
  it('re.M ^ is only after \\n, not after \\r', () => {
    expect(tiers(detectText('x\naider: refactor'))).toEqual(['A:Aider']);
    expect(detectText('x\raider: refactor')).toEqual([]);
    expect(detectText('x\u2028aider: refactor')).toEqual([]);
  });

  it('co-author lines: leading space and blank lines before them are fine', () => {
    expect(tiers(detectText('x\n\n   Co-authored-by: Claude <noreply@anthropic.com>'))).toEqual(['A:Claude']);
    expect(detectText('see Co-authored-by: Claude <noreply@anthropic.com>')).toEqual([]);
  });

  it('every co-author line is checked', () => {
    const msg = 'x\n\nCo-authored-by: Jane <jane@x.org>\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>\nCo-authored-by: Claude <noreply@anthropic.com>';
    expect(tiers(detectText(msg))).toEqual(['A:Claude', 'A:Cursor']);
  });

  it('long blank runs do not hang the matcher', () => {
    const body = `${'\n'.repeat(60_000)}x`;
    expect(detectPrDescription(body)).toEqual([]);
    expect(detectPrDescription('<!--'.repeat(10_000))).toEqual([]);
  });
});

describe('text signatures, declarations and tier C', () => {
  it.each([
    ['Claude', 'session-link', 'https://claude.ai/code/session_abc'],
    ['Codex', 'session-link', 'https://chatgpt.com/codex/tasks/task_e_1'],
    ['Devin', 'session-link', 'https://app.devin.ai/sessions/abc'],
    ['Cursor', 'session-link', 'https://cursor.com/agents/bc-123'],
    ['Jules', 'session-link', 'https://jules.google.com/task/1'],
    ['Amp', 'session-link', 'https://ampcode.com/threads/T-1'],
    ['Copilot', 'generated-footer', 'Generated by GitHub Copilot'],
    ['Gemini', 'generated-footer', 'Generated with [Gemini CLI]'],
    ['Cursor', 'generated-footer', 'generated with Cursor'],
  ])('%s %s: %s', (tool, kind, text) => {
    const hits = detectText(text);
    expect(tiers(hits)).toEqual([`A:${tool}`]);
    expect(hits[0]?.kind).toBe(kind);
  });

  it('declaration snippets continue to the end of the line and hide human emails', () => {
    const [hit] = detectPrDescription('Made with AI, reviewed by jane@x.org');
    expect(hit?.snippet).toBe('Made with AI, reviewed by [email]');
    const [agent] = detectPrDescription('**Agent:** Claude Code, Opus 5.5 wrote it');
    expect(agent?.snippet).toBe('**Agent:** Claude Code, Opus 5.5 wrote it');
  });

  it('tier C agents are found in identities and text', () => {
    expect(tiers(commit('Refactor', actor('Isaac', 'no-reply@databricks.com')))).toEqual(['C:Isaac (Databricks)']);
    expect(tiers(detectText('Created by [automated triage]'))).toEqual(['C:mlflow automated triage']);
  });

  it('redactEmails keeps AI no-reply addresses only when asked', () => {
    expect(redactEmails('a jane@x.org b noreply@anthropic.com')).toBe('a [email] b [email]');
    expect(redactEmails('a jane@x.org b noreply@anthropic.com', true)).toBe('a [email] b noreply@anthropic.com');
  });
});
