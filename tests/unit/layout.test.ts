import { describe, expect, it } from 'vitest';
import { anchorAt, layoutPages, pageAt, pageScrollTop, INSET } from '../../src/lib/state/layout';

describe('page geometry', () => {
  const sizes = [
    { width: 600, height: 800 },
    { width: 800, height: 600 },
  ];
  it('fits each page independently without a reserved titlebar', () => {
    const pages = layoutPages(sizes, 'width', 1048, 800, 0, 52);
    expect(pages[0].width).toBe(1048);
    expect(pages[1].width).toBe(1048);
    expect(pages[0].top).toBe(0);
    expect(pages[1].top).toBeCloseTo(pages[0].height + 12);
    expect(pageScrollTop(pages, 0, 52)).toBe(0);
    const jump = pageScrollTop(pages, 1, 52);
    expect(pages[1].top - jump).toBeGreaterThan(51);
    expect(anchorAt(pages, jump, 52)).toEqual({ page: 1, fraction: 0 });
  });
  it('fits a rotated page to both viewport dimensions', () => {
    const [page] = layoutPages(sizes, 'page', 1048, 848, 90, 84);
    expect(page.top).toBe(84 + INSET);
    expect(page.width).toBeLessThanOrEqual(1000);
    expect(page.top + page.height).toBeLessThanOrEqual(848 - INSET);
    expect(page.width / page.height).toBeCloseTo(800 / 600);
  });
  it('locates and restores an anchor at the same fraction after zoom', () => {
    const before = layoutPages(sizes, 1, 1000, 800, 0);
    const anchor = anchorAt(before, before[1].top + 150);
    const after = layoutPages(sizes, 2, 1000, 800, 0);
    expect(anchor).toEqual({ page: 1, fraction: 0.25 });
    expect(after[anchor.page].top + after[anchor.page].height * anchor.fraction).toBe(after[1].top + 300);
  });
  it('handles empty, above-first and below-last positions', () => {
    expect(pageAt([], 100)).toBe(0);
    const pages = layoutPages(sizes, 1, 1000, 800, 0);
    expect(pageAt(pages, 0)).toBe(0);
    expect(pageAt(pages, 99999)).toBe(1);
  });
  it('keeps fractional page jumps on the requested page when WebKit rounds scrolling', () => {
    const pages = layoutPages(
      Array.from({ length: 80 }, () => ({ width: 612, height: 792 })),
      'width',
      1025,
      780,
      0,
    );
    for (let index = 0; index < pages.length; index++) {
      const top = pageScrollTop(pages, index);
      expect(Number.isInteger(top)).toBe(true);
      expect(pageAt(pages, Math.floor(top) + INSET)).toBe(index);
      const browserTop = Math.round(pages[index].top - 52);
      expect(anchorAt(pages, browserTop, 52).page).toBe(index);
    }
  });
});
