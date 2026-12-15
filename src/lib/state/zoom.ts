import { clamp, pageAt } from './layout';
import type { PageLayout } from './layout';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export type ZoomAnchor = { page: number; x: number; y: number; viewportX: number; viewportY: number };

export function zoomAnchor(
  layout: PageLayout[],
  contentWidth: number,
  left: number,
  top: number,
  x: number,
  y: number,
): ZoomAnchor {
  const index = pageAt(layout, top + y);
  const page = layout[index];
  return {
    page: index,
    x: page ? (left + x - (contentWidth - page.width) / 2) / page.width : 0.5,
    y: page ? (top + y - page.top) / page.height : 0,
    viewportX: x,
    viewportY: y,
  };
}

export function zoomPosition(layout: PageLayout[], contentWidth: number, anchor: ZoomAnchor) {
  const page = layout[anchor.page];
  return page
    ? {
        left: Math.max(0, (contentWidth - page.width) / 2 + anchor.x * page.width - anchor.viewportX),
        top: Math.max(0, page.top + anchor.y * page.height - anchor.viewportY),
      }
    : { left: 0, top: 0 };
}

export function parseZoom(value: string): number | null {
  if (!/^\d+(?:[.,]\d+)?\s*%?$/.test(value.trim())) return null;
  const percent = Number(value.trim().replace('%', '').replace(',', '.'));
  return Number.isFinite(percent) && percent >= MIN_ZOOM * 100 && percent <= MAX_ZOOM * 100
    ? percent / 100
    : null;
}

export function boundZoom(scale: number): number {
  return clamp(Number.isFinite(scale) ? scale : 1, MIN_ZOOM, MAX_ZOOM);
}
