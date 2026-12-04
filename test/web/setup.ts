import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/preact';
import { afterEach, beforeEach, vi } from 'vitest';

// jsdom does not implement scrolling; the router calls it on navigation.
window.scrollTo = () => {};

// Unit tests never touch the network: any fetch a test does not stub itself fails like
// an offline browser would.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Network access is disabled in unit tests'))),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});
