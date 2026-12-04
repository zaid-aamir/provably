import { describe, expect, it } from 'vitest';
import { classifyMerge, hasSquashMarker } from '../../src/engine/merge-style';
import { countDeclared, percentFloor, type Countable } from '../../src/engine/counting';
import type { CommitNode, PullRequestNode } from '../../src/engine/types';

function mc(message: string, parents: number): CommitNode {
  return {
    sha: 'f'.repeat(40),
    message,
    authoredDate: '2026-11-01T00:00:00Z',
    committedDate: '2026-11-01T00:00:00Z',
    author: null,
    committer: null,
    parents: { totalCount: parents },
  };
}

function pr(mergeCommit: CommitNode | null, number = 12): PullRequestNode {
  return {
    prId: 'PR_x',
    number,
    title: 't',
    body: '',
    createdAt: '2026-11-01T00:00:00Z',
    mergedAt: '2026-11-01T00:00:00Z',
    headRefName: 'b',
    author: null,
    mergeCommit,
  };
}

describe('hasSquashMarker', () => {
  it.each([
    ['Fix parser (#12)', 12, true],
    ['Fix parser (#12)  ', 12, true],
    ['Fix parser (#12)\n\nbody (#3)', 12, true],
    ['Fix parser (#123)', 12, false],
    ['Fix parser (#1)', 12, false],
    ['(#12) Fix parser', 12, false],
    ['Fix parser\n\n(#12)', 12, false],
  ])('%j for #%i -> %s', (msg, n, want) => {
    expect(hasSquashMarker(msg, n)).toBe(want);
  });
});

describe('classifyMerge', () => {
  it('null mergeCommit is unknown', () => {
    expect(classifyMerge(pr(null), 1)).toBe('unknown');
  });
  it('2+ parents is a true merge, whatever the message', () => {
    expect(classifyMerge(pr(mc('Merge pull request #12 (#12)', 2)), 1)).toBe('merge');
  });
  it('1 parent with the marker is a squash', () => {
    expect(classifyMerge(pr(mc('Fix (#12)', 1)), 5)).toBe('squash');
    expect(classifyMerge(pr(mc('Fix (#12)', 1)), null)).toBe('squash');
  });
  it('1 parent, no marker, single-commit PR is a squash', () => {
    expect(classifyMerge(pr(mc('Fix', 1)), 1)).toBe('squash');
  });
  it('1 parent, no marker, several PR commits is a rebase', () => {
    expect(classifyMerge(pr(mc('Fix', 1)), 3)).toBe('rebase');
  });
  it('1 parent, no marker, unknown PR commit count is unknown', () => {
    expect(classifyMerge(pr(mc('Fix', 1)), null)).toBe('unknown');
  });
  it('a root mergeCommit is unknown', () => {
    expect(classifyMerge(pr(mc('Fix (#12)', 0)), 1)).toBe('unknown');
  });
});

describe('counting', () => {
  const item = (tier: 'A' | 'B' | 'C', commit: string | null, prN: number | null, squashTrace = false): Countable => ({
    tier,
    counts: { commit, pr: prN },
    squashTrace,
  });

  it('counts distinct items, ignores tier C and nulls', () => {
    const ev = [item('A', 'x', 1), item('B', 'x', 1), item('B', 'y', null), item('C', 'z', 2), item('A', null, null)];
    expect(countDeclared(ev, 'commit')).toEqual({ declared: 2, byTier: { A: 1, B: 1 }, viaSquashTrace: 0 });
    expect(countDeclared(ev, 'pr')).toEqual({ declared: 1, byTier: { A: 1, B: 0 }, viaSquashTrace: 0 });
  });

  it('an item is viaSquashTrace only when ALL its evidence is squashTrace', () => {
    const ev = [item('A', 's1', 1, true), item('B', 's1', 1, true), item('A', 's2', 2, true), item('A', 's2', 2, false)];
    expect(countDeclared(ev, 'pr').viaSquashTrace).toBe(1);
  });

  it.each([
    [1, 3, 33],
    [2, 3, 66],
    [1, 1000, 0],
    [5, 5, 100],
    [0, 7, 0],
    [0, 0, null],
  ])('percentFloor(%i, %i) = %s', (d, n, want) => {
    expect(percentFloor(d, n)).toBe(want);
  });
});
