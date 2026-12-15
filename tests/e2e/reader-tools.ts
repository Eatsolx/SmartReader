import type { Page } from '@playwright/test';

export async function revealReaderTools(page: Page) {
  const { x, y } = await page.locator('.reader-scroll').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.bottom - 3 };
  });
  await page.mouse.move(x, y);
}
