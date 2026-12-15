export type PageSize = { width: number; height: number };
export type Zoom = number | 'width' | 'page';
export type PageLayout = PageSize & { scale: number; top: number };
export const GAP = 12;
export const INSET = 24;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function layoutPages(
  sizes: PageSize[],
  zoom: Zoom,
  width: number,
  height: number,
  rotation: number,
  chromeHeight = 0,
): PageLayout[] {
  // Coordinates start at the window edge, including the glass above the paper.
  const fullWidth = zoom === 'width';
  let top = fullWidth ? 0 : chromeHeight + INSET;
  const availableWidth = Math.max(100, fullWidth ? width : width - INSET * 2);
  const availableHeight = Math.max(100, height - chromeHeight - INSET * 2);
  return sizes.map((size) => {
    const turned = rotation % 180 !== 0;
    const w = turned ? size.height : size.width;
    const h = turned ? size.width : size.height;
    const fitWidth = availableWidth / w;
    const scale =
      typeof zoom === 'number' ? zoom : fullWidth ? fitWidth : Math.min(fitWidth, availableHeight / h);
    const page = { width: w * scale, height: h * scale, scale, top };
    top += page.height + GAP;
    return page;
  });
}

// Binary search rather than walking every page on each scroll event.
export function pageAt(layout: PageLayout[], scrollTop: number): number {
  if (!layout.length) return 0;
  let low = 0;
  let high = layout.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    // scrollIntoView rounds the scroll offset to a CSS pixel, while page
    // heights are fractional. Count a page aligned to the edge as current.
    if (layout[mid].top <= scrollTop + 1) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function anchorAt(layout: PageLayout[], scrollTop: number, inset = INSET) {
  const page = pageAt(layout, scrollTop + inset);
  return {
    page,
    fraction: layout[page] ? clamp((scrollTop - layout[page].top) / layout[page].height, 0, 1) : 0,
  };
}

export function pageScrollTop(layout: PageLayout[], index: number, inset = INSET): number {
  // WKWebView can round scrollTop to an integer. Never round a requested page
  // backwards across its boundary, or its thumbnail/page number stays one behind.
  return Math.max(0, Math.ceil((layout[index]?.top ?? inset) - inset));
}
