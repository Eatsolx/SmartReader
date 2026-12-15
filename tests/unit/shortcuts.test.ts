import { describe, expect, it } from 'vitest';
import { shortcutAction, wheelScale } from '../../src/lib/state/shortcuts';

const key = (value: string, code: string, shiftKey = false) => ({
  key: value,
  code,
  metaKey: true,
  ctrlKey: false,
  shiftKey,
  altKey: false,
});
describe('reader shortcuts', () => {
  it('accepts equals, shifted plus, numpad and non-Latin physical keys', () => {
    for (const event of [
      key('=', 'Equal'),
      key('+', 'Equal', true),
      key('+', 'NumpadAdd'),
      key('无', 'Equal'),
    ]) {
      expect(shortcutAction(event)).toBe('zoom-in');
    }
    expect(shortcutAction(key('-', 'Minus'))).toBe('zoom-out');
    expect(shortcutAction(key('-', 'NumpadSubtract'))).toBe('zoom-out');
    expect(shortcutAction(key('D', 'KeyD', true))).toBe('sidebar');
    expect(shortcutAction(key('0', 'Digit0'))).toBe('fit-width');
  });
  it('leaves unmodified typing and accessibility modifiers alone', () => {
    expect(shortcutAction({ ...key('=', 'Equal'), metaKey: false })).toBeNull();
    expect(shortcutAction({ ...key('=', 'Equal'), altKey: true })).toBeNull();
    expect(shortcutAction({ ...key('=', 'Equal'), metaKey: false, ctrlKey: true })).toBe('zoom-in');
  });
  it('normalizes pinch/wheel deltas and bounds a single update', () => {
    expect(wheelScale(-20, 0)).toBeGreaterThan(1);
    expect(wheelScale(20, 0)).toBeLessThan(1);
    expect(wheelScale(1, 1)).toBe(wheelScale(16, 0));
    expect(wheelScale(100000, 0)).toBe(wheelScale(120, 0));
    expect(wheelScale(-1, 0)).toBeLessThan(1.002);
    expect(wheelScale(-10, 0, true)).toBeGreaterThan(wheelScale(-10, 0));
    expect(wheelScale(NaN, 0)).toBe(1);
  });
});
