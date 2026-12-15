import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { pdfFixture } from '../fixture';
import { revealReaderTools } from './reader-tools';

async function openPdf(page: Page, pages = 12) {
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'quiet.pdf', mimeType: 'application/pdf', buffer: pdfFixture(pages) });
  await expect(page.locator('canvas.ready').first()).toBeAttached();
  await expect(page.locator('.textLayer').filter({ hasText: 'Quiet reading.' }).first()).toBeAttached();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('keeps neutral white surfaces even when the system prefers dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const surfaces = await page.evaluate(() =>
    [document.documentElement, document.body, document.querySelector('main')!].map(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  );
  expect(surfaces).toEqual(['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
  await openPdf(page);
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('Page 7.');
  const highlight = page.locator('[data-page="7"] .search-highlights span').first();
  await expect(highlight).toHaveCSS('background-color', 'rgb(255, 223, 101)');
});

test('opens a real PDF in the workspace, selects text, and reveals reading controls only on hover', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('button', { name: '打开文件', exact: true })).toBeVisible();
  await openPdf(page);
  await expect(page.getByRole('toolbar')).toBeHidden();
  const before = await page.locator('.pdf-page').first().boundingBox();
  await revealReaderTools(page);
  await expect(page.getByRole('toolbar')).toBeVisible();
  expect(await page.locator('.pdf-page').first().boundingBox()).toEqual(before);
  await page.mouse.move(800, 300);
  await expect(page.getByRole('toolbar')).toBeHidden();
  const selected = await page
    .locator('.textLayer')
    .first()
    .evaluate((element) => {
      const selection = window.getSelection()!;
      selection.selectAllChildren(element);
      return selection.toString();
    });
  expect(selected).toContain('Quiet reading.');
  expect(errors).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('reading.png') });
});

test('selects bottom-line PDF text through hidden controls and their padding', async ({ page }) => {
  await openPdf(page);
  await page.locator('.pdf-page[data-page="2"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const line = page.locator('[data-page="2"] .textLayer span').filter({ hasText: 'Searchable text' });
  await expect(line).toBeAttached();
  for (const offset of [42, 74]) {
    const { x, y, end } = await line.evaluate((element, offset) => {
      const scroller = element.closest('.reader-scroll')!;
      const rect = element.getBoundingClientRect();
      scroller.scrollTop += rect.top + rect.height / 2 - (innerHeight - offset);
      const bounds = element.getBoundingClientRect();
      const text = element.firstChild!;
      const range = document.createRange();
      range.setStart(text, text.textContent!.indexOf('selectable'));
      range.setEnd(text, text.textContent!.length);
      const word = range.getBoundingClientRect();
      return { x: word.right - 1, y: bounds.top + bounds.height / 2, end: word.left + 1 };
    }, offset);
    await page.mouse.move(x, y);
    await expect(page.getByRole('toolbar')).toBeHidden();
    const hit = await page.evaluate(
      ({ x, y }) => {
        const zone = document.querySelector('.toolbar-zone')!.getBoundingClientRect();
        return (
          x > zone.left &&
          x < zone.right &&
          y > zone.top &&
          !!document.elementFromPoint(x, y)?.closest('.textLayer')
        );
      },
      { x, y },
    );
    expect(hit).toBe(true);
    await page.mouse.down();
    await page.mouse.move(end, y, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('selectable words.');
    await page.evaluate(() => getSelection()?.removeAllRanges());
  }
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await page.mouse.down();
  await revealReaderTools(page);
  await expect(page.getByRole('toolbar')).toBeHidden();
  await page.mouse.up();
});

test('searches text, changes view, navigates and restores a reading position', async ({ page }) => {
  await openPdf(page);
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('Page 7.');
  await expect(page.locator('.search-count')).toHaveText('1 / 1 页');
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('7');
  await expect(page.locator('[data-page="7"] .search-highlights span')).not.toHaveCount(0);
  await page.keyboard.press('Escape');
  await revealReaderTools(page);
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('7');
  await page.getByRole('button', { name: '显示缩略图' }).click();
  await page.getByRole('tab', { name: '目录', exact: true }).click();
  await page.getByRole('button', { name: 'A quiet beginning' }).click();
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('1');
  await page.getByRole('button', { name: '关闭侧栏' }).click();
  await revealReaderTools(page);
  await page.getByRole('spinbutton', { name: '页码' }).fill('6');
  await page.getByRole('spinbutton', { name: '页码' }).press('Enter');
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('6');
  await page.waitForFunction(() =>
    localStorage.getItem('smartreader-next.positions.v1')?.includes('"page":5'),
  );
  await page.reload();
  await openPdf(page);
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('6');
});

test('virtualizes canvases and closes without leaving document resources', async ({ page }) => {
  await openPdf(page, 80);
  await revealReaderTools(page);
  await page.getByRole('spinbutton', { name: '页码' }).fill('60');
  await page.getByRole('spinbutton', { name: '页码' }).press('Enter');
  await expect(page.locator('[data-page="60"] canvas')).toHaveClass('ready');
  expect(await page.locator('.pdf-page').count()).toBeLessThan(10);
  await expect(page.locator('[data-page="1"]')).toHaveCount(0);
  const active = await page
    .locator('.pdf-page canvas')
    .evaluateAll(
      (canvases) =>
        canvases.filter((canvas) => canvas instanceof HTMLCanvasElement && canvas.width > 0).length,
    );
  expect(active).toBeLessThan(6);
  await page.getByRole('button', { name: '更多选项' }).click();
  await page.getByRole('menuitem', { name: '关闭文档' }).click();
  await expect(page.locator('.pdf-page')).toHaveCount(0);
  await expect(page.locator('.document-tab')).toHaveCount(0);
  await expect(page.locator('.library-page')).toBeVisible();
  await expect(page.getByRole('button', { name: '打开文件', exact: true })).toBeVisible();
});

test('reports a damaged PDF and can recover', async ({ page }) => {
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({
      name: 'broken.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\nbroken'),
    });
  await expect(page.getByRole('alert')).toContainText('损坏');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await openPdf(page);
});

test('preserves the page while resizing and rotating without observer loops', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPdf(page);
  await revealReaderTools(page);
  await page.getByRole('spinbutton', { name: '页码' }).fill('7');
  await page.getByRole('spinbutton', { name: '页码' }).press('Enter');
  await expect(page.locator('[data-page="7"] canvas')).toHaveClass('ready');
  await page.setViewportSize({ width: 860, height: 680 });
  await expect(page.locator('[data-page="7"]')).toHaveCSS('width', '860px');
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('7');
  await revealReaderTools(page);
  await page.getByRole('button', { name: '更多选项' }).click();
  await page.getByRole('menuitem', { name: '向右旋转' }).click();
  await expect
    .poll(async () =>
      page.locator('[data-page="7"]').evaluate((element) => element.clientWidth > element.clientHeight),
    )
    .toBe(true);
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('7');
  expect(errors).toEqual([]);
});

test('follows an internal link, returns, and opens external links separately', async ({ page, context }) => {
  await context.route('https://example.com/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>External link</title>' }),
  );
  await openPdf(page);
  await page.getByRole('link', { name: '跳转到文档内链接' }).click();
  await expect(page.locator('[data-page="3"] canvas')).toHaveClass('ready');
  await revealReaderTools(page);
  await page.getByRole('button', { name: '返回上次位置' }).click();
  await expect(page.locator('[data-page="1"] canvas')).toHaveClass('ready');
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'https://example.com/' }).click();
  await expect(await popup).toHaveURL('https://example.com/');
  await expect(page.locator('.pdf-page')).toHaveCount(12);
});

test('supports zoom shortcuts, non-Latin input keys and trackpad-style pinch without scaling UI', async ({
  page,
}) => {
  await openPdf(page);
  const documentPage = page.locator('.pdf-page').first();
  const baseWidth = await documentPage.evaluate((element) => element.clientWidth);
  const toolbarHeight = await page.locator('.toolbar').evaluate((element) => element.clientHeight);
  await page.keyboard.press('ControlOrMeta+=');
  await expect.poll(() => documentPage.evaluate((element) => element.clientWidth)).toBeGreaterThan(baseWidth);
  await page.keyboard.press('ControlOrMeta+-');
  await expect.poll(() => documentPage.evaluate((element) => element.clientWidth)).toBeCloseTo(baseWidth, 0);
  await page.keyboard.press('ControlOrMeta+Shift+=');
  await expect.poll(() => documentPage.evaluate((element) => element.clientWidth)).toBeGreaterThan(baseWidth);
  await page.keyboard.press('ControlOrMeta+0');
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '无',
        code: 'Equal',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await expect.poll(() => documentPage.evaluate((element) => element.clientWidth)).toBeGreaterThan(baseWidth);
  await page.keyboard.press('ControlOrMeta+0');
  await page.locator('.reader-scroll').dispatchEvent('wheel', { ctrlKey: true, deltaY: -30, deltaMode: 0 });
  await expect.poll(() => documentPage.evaluate((element) => element.clientWidth)).toBeGreaterThan(baseWidth);
  expect(await page.locator('.toolbar').evaluate((element) => element.clientHeight)).toBe(toolbarHeight);
});

test('opens real lazy thumbnails on demand, jumps to a page and frees previews on close', async ({
  page,
}) => {
  await openPdf(page, 80);
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+d');
  await expect(page.getByRole('tab', { name: '缩略图', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.thumbnail canvas.ready').first()).toBeAttached();
  const ink = await page
    .locator('.thumbnail canvas.ready')
    .first()
    .evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let index = 0; index < pixels.length; index += 4)
        if (pixels[index] < 180 && pixels[index + 3]) dark++;
      return dark;
    });
  expect(ink).toBeGreaterThan(20);
  const target = page.getByRole('button', { name: '转到第 20 页', exact: true });
  await target.scrollIntoViewIfNeeded();
  await expect(target.locator('canvas')).toHaveClass('ready');
  await target.click();
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('20');
  await expect(target).toHaveAttribute('aria-current', 'page');
  const live = await page
    .locator('.thumbnail canvas')
    .evaluateAll((items) => items.filter((item) => (item as HTMLCanvasElement).width > 0).length);
  expect(live).toBeLessThan(12);
  await page.getByRole('button', { name: '关闭侧栏' }).click();
  await expect(page.locator('.thumbnail')).toHaveCount(0);
  await expect(page.locator('input[aria-label="页码"]')).toHaveValue('20');
});
