import { afterEach, expect, it, vi } from 'vitest';
import { applyTheme, readTheme } from '../../src/lib/state/theme';

afterEach(() => vi.unstubAllGlobals());

it('defaults to white and restores only a valid explicit dark preference', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const dataset: Record<string, string> = {};
  vi.stubGlobal('document', { documentElement: { dataset } });
  expect(readTheme()).toBe('light');
  applyTheme('dark');
  expect(dataset.theme).toBe('dark');
  expect(readTheme()).toBe('dark');
  applyTheme('light');
  expect(readTheme()).toBe('light');
  storage.set('smartreader-next.theme.v1', 'invalid');
  expect(readTheme()).toBe('light');
});

it('still applies the UI theme when storage is blocked', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw Error('denied');
    },
    setItem: () => {
      throw Error('quota');
    },
  });
  const dataset: Record<string, string> = {};
  vi.stubGlobal('document', { documentElement: { dataset } });
  expect(readTheme()).toBe('light');
  expect(() => applyTheme('dark')).not.toThrow();
  expect(dataset.theme).toBe('dark');
});
