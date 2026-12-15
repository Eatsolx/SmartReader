import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPosition, savePosition } from '../../src/lib/state/history';

describe('local reading positions', () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });
  it('restores a position and clamps a changed document length', () => {
    savePosition('doc', { page: 19, fraction: 0.42, zoom: 'width', rotation: 90 });
    expect(readPosition('doc', 4)).toEqual({ page: 3, fraction: 0.42, zoom: 'width', rotation: 90 });
  });
  it('ignores invalid storage and never prevents opening', () => {
    storage.set('smartreader-next.positions.v1', 'broken json');
    expect(readPosition('doc', 2)).toBeNull();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw Error('denied');
      },
      setItem: () => {
        throw Error('quota');
      },
    });
    expect(() => savePosition('doc', { page: 0, fraction: 0, zoom: 1, rotation: 0 })).not.toThrow();
  });
  it('caps history to 100 documents without saving filenames or text', () => {
    for (let index = 0; index < 110; index++)
      savePosition(`doc${index}`, { page: 0, fraction: 0, zoom: 1, rotation: 0 });
    expect(readPosition('doc0', 1)).toBeNull();
    expect(readPosition('doc109', 1)?.page).toBe(0);
    expect(Object.keys(JSON.parse(storage.get('smartreader-next.positions.v1')!))).toHaveLength(100);
  });
});
