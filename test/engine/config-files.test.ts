import { describe, expect, it } from 'vitest';
import { AGENTS_MD_TOOL, detectConfigFiles } from '../../src/engine/config-files';
import type { ScanData, TreeEntry } from '../../src/engine/types';
import sampleJson from '../fixtures/sample-scan.json';
import mergeStylesJson from '../fixtures/merge-styles-scan.json';
import truncatedJson from '../fixtures/truncated-scan.json';

const sample: ScanData = sampleJson;
const mergeStyles: ScanData = mergeStylesJson;
const truncated: ScanData = truncatedJson;

const blob = (name: string): TreeEntry => ({ name, type: 'blob' });
const tree = (name: string): TreeEntry => ({ name, type: 'tree' });
const withFiles = (rootFiles: TreeEntry[], githubDir: TreeEntry[] = []) => ({ ...sample, rootFiles, githubDir });

describe('detectConfigFiles', () => {
  it('finds CLAUDE.md and .github/copilot-instructions.md in the sample fixture', () => {
    const got = detectConfigFiles(sample);
    expect(got.map((e) => [e.tool, e.subject])).toEqual([
      ['Claude', { type: 'file', path: 'CLAUDE.md' }],
      ['Copilot', { type: 'file', path: '.github/copilot-instructions.md' }],
    ]);
    expect(got.map((e) => e.url)).toEqual([
      'https://github.com/example-org/widget/blob/a000000000000000000000000000000000000006/CLAUDE.md',
      'https://github.com/example-org/widget/blob/a000000000000000000000000000000000000006/.github/copilot-instructions.md',
    ]);
  });

  it('finds the .cursor folder (merge-styles) and nothing in a repo without config files (truncated)', () => {
    const [cursor, ...rest] = detectConfigFiles(mergeStyles);
    expect(rest).toEqual([]);
    expect(cursor?.tool).toBe('Cursor');
    expect(cursor?.snippet).toBe('.cursor/');
    expect(cursor?.url).toBe('https://github.com/example-org/styles/tree/c000000000000000000000000000000000000006/.cursor');
    expect(detectConfigFiles(truncated)).toEqual([]);
  });

  it('covers all five config files, in a fixed order', () => {
    const got = detectConfigFiles(
      withFiles([blob('.cursorrules'), tree('.cursor'), blob('AGENTS.md'), blob('CLAUDE.md')], [blob('copilot-instructions.md')]),
    );
    expect(got.map((e) => `${e.tool}:${e.subject.type === 'file' ? e.subject.path : ''}`)).toEqual([
      'Claude:CLAUDE.md',
      `${AGENTS_MD_TOOL}:AGENTS.md`,
      'Cursor:.cursor',
      'Cursor:.cursorrules',
      'Copilot:.github/copilot-instructions.md',
    ]);
  });

  it('is tier A repo evidence that never counts', () => {
    for (const e of detectConfigFiles(withFiles([blob('CLAUDE.md'), tree('.cursor')]))) {
      expect(e).toMatchObject({
        tier: 'A',
        kind: 'config-file',
        source: 'repo-file',
        counts: { commit: null, pr: null },
        squashTrace: false,
        date: null,
      });
      expect(e.id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('needs the exact name and entry type', () => {
    expect(detectConfigFiles(withFiles([blob('claude.md'), blob('.cursor'), tree('CLAUDE.md'), blob('AGENTS.md.bak')]))).toEqual([]);
    // copilot-instructions.md only counts inside .github/
    expect(detectConfigFiles(withFiles([blob('copilot-instructions.md')]))).toEqual([]);
  });

  it('falls back to the branch name when the head sha is unknown', () => {
    const scan = { ...withFiles([blob('CLAUDE.md')]), repo: { ...sample.repo, headSha: null } };
    expect(detectConfigFiles(scan)[0]?.url).toBe('https://github.com/example-org/widget/blob/main/CLAUDE.md');
  });
});
