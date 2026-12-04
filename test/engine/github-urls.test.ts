import { describe, expect, it } from 'vitest';
import {
  commitUrl,
  commitsUrl,
  compareUrl,
  fileUrl,
  isGitHubUrl,
  prCommitUrl,
  prUrl,
  repoUrl,
  treeUrl,
} from '../../src/engine/github-urls';

const r = { owner: 'example-org', name: 'widget' };

describe('GitHub URL builders', () => {
  it('builds links', () => {
    expect(repoUrl(r)).toBe('https://github.com/example-org/widget');
    expect(commitUrl(r, 'abc123')).toBe('https://github.com/example-org/widget/commit/abc123');
    expect(prUrl(r, 42)).toBe('https://github.com/example-org/widget/pull/42');
    expect(prCommitUrl(r, 42, 'abc')).toBe('https://github.com/example-org/widget/pull/42/commits/abc');
    expect(fileUrl(r, 'abc', '.github/copilot-instructions.md')).toBe(
      'https://github.com/example-org/widget/blob/abc/.github/copilot-instructions.md',
    );
    expect(treeUrl(r, 'abc', '.cursor')).toBe('https://github.com/example-org/widget/tree/abc/.cursor');
    expect(treeUrl(r, 'abc')).toBe('https://github.com/example-org/widget/tree/abc');
    expect(commitsUrl(r, 'main')).toBe('https://github.com/example-org/widget/commits/main');
    expect(compareUrl(r, 'a', 'b')).toBe('https://github.com/example-org/widget/compare/a...b');
  });

  it('encodes path segments', () => {
    expect(fileUrl(r, 'abc', 'docs/a b#c.md')).toBe('https://github.com/example-org/widget/blob/abc/docs/a%20b%23c.md');
  });

  it('recognises github.com links only', () => {
    expect(isGitHubUrl('https://github.com/a/b')).toBe(true);
    expect(isGitHubUrl('http://github.com/a/b')).toBe(false);
    expect(isGitHubUrl('https://github.com.evil.example/a')).toBe(false);
    expect(isGitHubUrl('javascript:alert(1)')).toBe(false);
  });
});
