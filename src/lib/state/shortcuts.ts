type Key = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

export function shortcutAction(event: Key): string | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey && (key === 'o' || event.code === 'KeyO')) return 'library';
  if (event.shiftKey && (key === 'a' || event.code === 'KeyA')) return 'quote';
  if (event.shiftKey && (key === 'x' || event.code === 'KeyX')) return 'region';
  if (key === ',' || event.code === 'Comma') return 'settings';
  if (key === 'j' || event.code === 'KeyJ') return 'chat';
  if (key === 'g' || event.code === 'KeyG') return 'find-next';
  // Physical-key fallback works with Chinese/non-Latin input sources too.
  if (key === '+' || key === '=' || event.code === 'Equal' || event.code === 'NumpadAdd') return 'zoom-in';
  if (key === '-' || key === '_' || event.code === 'Minus' || event.code === 'NumpadSubtract')
    return 'zoom-out';
  if (event.shiftKey && (key === 'd' || event.code === 'KeyD')) return 'sidebar';
  if (event.shiftKey && (key === 'l' || event.code === 'KeyL')) return 'toggle-theme';
  const shortcuts: Record<string, string> = {
    o: 'open',
    f: 'search',
    '0': 'fit-width',
    '1': 'actual-size',
    '9': 'fit-page',
    r: 'rotate',
  };
  const physical: Record<string, string> = {
    KeyO: 'open',
    KeyF: 'search',
    Digit0: 'fit-width',
    Digit1: 'actual-size',
    Digit9: 'fit-page',
    KeyR: 'rotate',
  };
  return shortcuts[key] ?? physical[event.code] ?? null;
}

export function wheelScale(delta: number, mode: number, pinch = false): number {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? 400 : 1);
  if (!Number.isFinite(pixels)) return 1;
  const bound = pinch ? 40 : 120;
  return Math.exp(-Math.max(-bound, Math.min(bound, pixels)) * (pinch ? 0.006 : 0.0015));
}
