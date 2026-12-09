import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  loadSettings,
  saveSettings,
  settingsFromSearch,
  settingsQuery,
} from '../../src/web/scan-settings';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('scan settings', () => {
  it('starts at Standard with the code check off', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ depth: 'standard', code: false });
  });

  it('remembers the choice', () => {
    saveSettings({ depth: 'max', code: true });
    expect(loadSettings()).toEqual({ depth: 'max', code: true });
  });

  it('ignores a broken stored value', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ depth: 'huge', code: 'yes' }));
    expect(loadSettings().depth).toBe('standard');
  });

  it('keeps working when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveSettings({ depth: 'deep', code: false })).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('reads and writes the address query; the address wins over storage', () => {
    expect(settingsQuery(DEFAULT_SETTINGS)).toBe('');
    expect(settingsQuery({ depth: 'deep', code: true })).toBe('?depth=deep&code=1');
    expect(settingsFromSearch('?depth=max', { depth: 'deep', code: true })).toEqual({ depth: 'max', code: true });
    expect(settingsFromSearch('?depth=nope&code=0', { depth: 'deep', code: true })).toEqual({ depth: 'deep', code: false });
  });
});
