/**
 * Every assertion in reference/test_detectors.py, one row each, in the same order.
 * Helpers mirror the Python ones: C() builds a commit from "Name <email>" strings, P() builds a
 * PR from an author string ("x[bot]" = a Bot account named x, like GraphQL's __typename "Bot").
 */
import { describe, expect, it } from 'vitest';
import { detectCommit, detectPrMeta, type Hit } from '../../src/engine/detectors';
import type { Actor, GitActor } from '../../src/engine/types';

/** tiers(h): sorted distinct (tier, tool) pairs. */
const tiers = (hits: Hit[]) => [...new Set(hits.map((h) => `${h.tier}:${h.tool}`))].sort();

function gitActor(s: string): GitActor {
  const m = /^(.*?) <(.*)>$/.exec(s);
  return m ? { name: m[1] ?? '', email: m[2] ?? '', user: null } : { name: s, email: null, user: null };
}

function prActor(s: string): Actor {
  const m = /^(.*)\[bot\]$/.exec(s);
  return m ? { __typename: 'Bot', login: m[1] ?? '' } : { __typename: 'User', login: s };
}

const C = (msg: string, author = 'Jane <jane@x.org>', committer = 'GitHub <noreply@github.com>') =>
  detectCommit({ message: msg, author: gitActor(author), committer: gitActor(committer) });
const P = (body: string, author = 'jane') => detectPrMeta({ body, author: prActor(author) });

type Row = [line: number, label: string, run: () => Hit[], want: string | null];

/** want = a "tier:tool" pair that must be in tiers(...), or null for "tiers(...) == []". */
const ROWS: Row[] = [
  // --- should detect ---
  [10, 'Claude co-author trailer', () => C('fix\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'), 'A:Claude'],
  [11, 'Claude Code footer', () => C('fix\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)'), 'A:Claude'],
  [12, 'Cursor co-author', () => C('x\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>'), 'A:Cursor'],
  [13, 'Devin bot author', () => C('x', 'Devin AI <158243242+devin-ai-integration[bot]@users.noreply.github.com>'), 'A:Devin'],
  [14, 'Copilot co-author', () => C('x\n\nCo-authored-by: copilot-swe-agent[bot] <198982749+Copilot@users.noreply.github.com>'), 'A:Copilot'],
  [15, 'Codex co-author', () => C('x\n\nCo-authored-by: Codex <noreply@openai.com>'), 'A:Codex'],
  [16, 'aider: prefix', () => C('aider: refactor parser'), 'A:Aider'],
  [17, 'claude[bot] PR author', () => P('hi', 'claude[bot]'), 'A:Claude'],
  [18, 'Devin session link', () => P('Link to Devin session: https://app.devin.ai/sessions/abc'), 'A:Devin'],
  [19, 'ticked "AI assistance was used"', () => P('- [x] AI assistance was used during the creation of this PR.'), 'B:declared'],
  [20, 'ticked "I used AI"', () => P('- [x] I used AI to investigate the root cause and implement the fix.'), 'B:declared'],
  [21, '"Made with AI"', () => P('Made with AI, reviewed by me.'), 'B:declared'],
  [22, 'italic "Authored by an AI agent"', () => P('_Authored by an AI agent on behalf of @someone_'), 'B:declared'],
  [23, '"**Agent:** Claude Code"', () => P('## 🤖 Agent context\n**Autonomy:** Human-driven\n**Agent:** Claude Code, Opus 5.5 wrote it'), 'B:declared'],
  [24, 'written by Isaac (tier C)', () => P('This pull request and its description were written by Isaac.'), 'C:Isaac (Databricks)'],
  // --- must NOT detect (false positives seen in the data) ---
  [27, 'human at Anthropic', () => C('fix', 'Sam Attard <sattard@anthropic.com>'), null],
  [28, 'human named Claude', () => C('x\n\nCo-authored-by: Claude Dupont <claude.dupont@gmail.com>'), null],
  [29, 'human named Devin', () => C('x\n\nCo-authored-by: Devin Smith <devin@smith.dev>'), null],
  [30, 'unticked template', () => P('- [ ] I used AI to... [fill here]\n- [ ] I did not use AI'), null],
  [31, 'AI policy checkbox', () => P('- [x] I have followed the AI contribution policy and fully understand the code, including any code generated with AI assistance.'), null],
  [32, 'self-review advice', () => P('You should self-review all PRs, especially if they were generated with AI.'), null],
  [33, 'Cursor Bugbot summary', () => P('<!-- CURSOR_SUMMARY -->\n> [!NOTE]\n> Fixes x\n<sup>Written by [Cursor Bugbot](https://cursor.com/dashboard/bugbot) for commit abc.</sup>\n<!-- /CURSOR_SUMMARY -->'), null],
  [34, 'HTML comment in template', () => P('<!-- If you used Claude Code, add: Generated with [Claude Code] -->'), null],
  [35, 'changeset checkbox', () => P('- [x] This change affects published code, and I have generated a changeset'), null],
  [36, '"- [x] No."', () => P('- [x] No.'), null],
  [37, 'dependabot', () => P('Bumps lodash.', 'dependabot[bot]'), null],
];

describe('reference/test_detectors.py (1:1)', () => {
  it('has one row per Python assertion', () => {
    expect(ROWS).toHaveLength(26);
  });

  it.each(ROWS)('line %i: %s', (_line, _label, run, want) => {
    const got = tiers(run());
    if (want === null) expect(got).toEqual([]);
    else expect(got).toContain(want);
  });
});
