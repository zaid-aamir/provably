import { describe, expect, it } from 'vitest';
import {
  badgePath,
  formatRepo,
  parseReportPath,
  parseRepoInput,
  repoKey,
  reportPath,
  scanApiPath,
} from '../../src/engine/repo';

const ref = (owner: string, name: string) => ({ owner, name });

describe('parseRepoInput', () => {
  it.each([
    ['facebook/react', ref('facebook', 'react')],
    ['  facebook/react  ', ref('facebook', 'react')],
    ['facebook/react/', ref('facebook', 'react')],
    ['github.com/facebook/react', ref('facebook', 'react')],
    ['www.github.com/facebook/react', ref('facebook', 'react')],
    ['https://github.com/facebook/react', ref('facebook', 'react')],
    ['http://github.com/facebook/react', ref('facebook', 'react')],
    ['HTTPS://GitHub.com/Facebook/React', ref('Facebook', 'React')],
    ['https://github.com/facebook/react.git', ref('facebook', 'react')],
    ['https://github.com/facebook/react/', ref('facebook', 'react')],
    ['https://github.com/facebook/react/tree/main/packages', ref('facebook', 'react')],
    ['https://github.com/facebook/react/pull/123', ref('facebook', 'react')],
    ['https://github.com/facebook/react?tab=readme', ref('facebook', 'react')],
    ['https://github.com/facebook/react#readme', ref('facebook', 'react')],
    ['git@github.com:facebook/react.git', ref('facebook', 'react')],
    ['ssh://git@github.com/facebook/react.git', ref('facebook', 'react')],
    ['socketio/socket.io', ref('socketio', 'socket.io')],
    ['octo-org/.github', ref('octo-org', '.github')],
    ['user_corp/repo_name-1', ref('user_corp', 'repo_name-1')],
  ])('accepts %s', (input, expected) => {
    expect(parseRepoInput(input)).toEqual(expected);
  });

  it.each([
    '',
    '   ',
    'facebook',
    'facebook/',
    '/react',
    'facebook/react/extra',
    'face book/react',
    '-facebook/react',
    '_facebook/react',
    'facebook/..',
    'facebook/.',
    'facebook/.git',
    'facebook/re%61ct',
    'facebook/react!',
    'https://gitlab.com/facebook/react',
    'https://gist.github.com/someone/abc123',
    'https://github.com/facebook',
    'https://github.com.evil.example/facebook/react',
    'https://evil.example/github.com/facebook/react',
    'gitlab.com/facebook/react',
    'a'.repeat(40) + '/react',
    'facebook/' + 'r'.repeat(101),
  ])('rejects %j', (input) => {
    expect(parseRepoInput(input)).toBeNull();
  });
});

describe('paths', () => {
  it('formats and keys repos', () => {
    expect(formatRepo(ref('Facebook', 'React'))).toBe('Facebook/React');
    expect(repoKey(ref('Facebook', 'React'))).toBe('facebook/react');
  });

  it('builds report paths, prefixing reserved owners', () => {
    expect(reportPath(ref('facebook', 'react'))).toBe('/facebook/react');
    expect(reportPath(ref('api', 'thing'))).toBe('/-/api/thing');
    expect(reportPath(ref('Badge', 'thing'))).toBe('/-/Badge/thing');
  });

  it('parses report paths', () => {
    expect(parseReportPath('/facebook/react')).toEqual(ref('facebook', 'react'));
    expect(parseReportPath('/facebook/react/')).toEqual(ref('facebook', 'react'));
    expect(parseReportPath('/facebook/react/tree/main')).toEqual(ref('facebook', 'react'));
    expect(parseReportPath('/-/api/thing')).toEqual(ref('api', 'thing'));
    expect(parseReportPath('/socketio/socket.io')).toEqual(ref('socketio', 'socket.io'));
    expect(parseReportPath('/api/scan')).toBeNull();
    expect(parseReportPath('/_app/index-abc.js')).toBeNull();
    expect(parseReportPath('/about')).toBeNull();
    expect(parseReportPath('/')).toBeNull();
    expect(parseReportPath('/%E0%A4%A/x')).toBeNull();
  });

  it('round-trips report paths', () => {
    for (const r of [ref('facebook', 'react'), ref('api', 'x'), ref('a-b', 'c.d_e')]) {
      expect(parseReportPath(reportPath(r))).toEqual(r);
    }
  });

  it('builds API paths', () => {
    expect(scanApiPath(ref('facebook', 'react'))).toBe('/api/scan?repo=facebook%2Freact');
    expect(badgePath(ref('facebook', 'react'))).toBe('/badge/facebook/react');
  });
});
