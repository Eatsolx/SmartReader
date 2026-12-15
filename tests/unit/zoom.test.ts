import { describe, expect, it } from 'vitest';
import { layoutPages } from '../../src/lib/state/layout';
import { boundZoom, parseZoom, zoomAnchor, zoomPosition } from '../../src/lib/state/zoom';

describe('continuous zoom', () => {
  it('parses precise percentages without accepting invalid or out-of-range drafts', () => {
    expect(parseZoom('137.5%')).toBe(1.375);
    expect(parseZoom(' 87,5 ')).toBe(0.875);
    for (const value of ['', 'abc', '1e2', '24', '401', '-50', 'Infinity'])
      expect(parseZoom(value)).toBeNull();
    expect(boundZoom(9)).toBe(4);
    expect(boundZoom(0.01)).toBe(0.25);
    expect(boundZoom(NaN)).toBe(1);
  });
  it('keeps an off-center document point under the cursor through repeated scales', () => {
    const sizes = Array.from({ length: 12 }, () => ({ width: 612, height: 792 }));
    const initial = layoutPages(sizes, 1.5, 1040, 780, 0);
    const contentWidth = Math.max(1040, initial[0].width + 48);
    const anchor = zoomAnchor(initial, contentWidth, 0, initial[6].top + 100, 700, 250);
    for (const scale of [1.8, 2.4, 3, 1.5]) {
      const pages = layoutPages(sizes, scale, 1040, 780, 0);
      const width = Math.max(1040, pages[0].width + 48);
      const position = zoomPosition(pages, width, anchor);
      expect((width - pages[6].width) / 2 + anchor.x * pages[6].width - position.left).toBeCloseTo(700, 5);
      expect(pages[6].top + anchor.y * pages[6].height - position.top).toBeCloseTo(250, 5);
    }
  });
});
