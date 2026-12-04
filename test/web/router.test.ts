import { describe, expect, it } from 'vitest';
import { matchRoute } from '../../src/web/router';

describe('matchRoute', () => {
  it.each([
    ['/', { page: 'home' }],
    ['/about', { page: 'about' }],
    ['/about/', { page: 'about' }],
    ['/privacy', { page: 'privacy' }],
    ['/facebook/react', { page: 'report', repo: { owner: 'facebook', name: 'react' } }],
    ['/-/api/thing', { page: 'report', repo: { owner: 'api', name: 'thing' } }],
    ['/nope', { page: 'not-found' }],
    ['/api/scan', { page: 'not-found' }],
  ])('%s', (path, expected) => {
    expect(matchRoute(path)).toEqual(expected);
  });
});
