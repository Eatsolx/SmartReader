import { clamp } from './layout';
import type { Zoom } from './layout';

export type ReadingPosition = { page: number; fraction: number; zoom: Zoom; rotation: number };
const KEY = 'smartreader-next.positions.v1';
const LIMIT = 100;

function all(): Record<string, ReadingPosition> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function readPosition(fingerprint: string, pages: number): ReadingPosition | null {
  const value = all()[fingerprint];
  if (!value || !Number.isFinite(value.page)) return null;
  const zoom =
    value.zoom === 'width' || value.zoom === 'page'
      ? value.zoom
      : typeof value.zoom === 'number' && Number.isFinite(value.zoom)
        ? clamp(value.zoom, 0.25, 4)
        : 'width';
  return {
    page: clamp(Math.trunc(value.page), 0, Math.max(0, pages - 1)),
    fraction: Number.isFinite(value.fraction) ? clamp(value.fraction, 0, 1) : 0,
    zoom,
    rotation: [0, 90, 180, 270].includes(value.rotation) ? value.rotation : 0,
  };
}

export function savePosition(fingerprint: string, position: ReadingPosition): void {
  if (!fingerprint) return;
  try {
    const positions = all();
    delete positions[fingerprint];
    positions[fingerprint] = position;
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(positions).slice(-LIMIT))));
  } catch {
    /* Storage can be unavailable or full; reading must still work. */
  }
}
