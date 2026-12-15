import { expect, test } from '@playwright/test';
import { pdfFixture } from '../fixture';
import { revealReaderTools } from './reader-tools';

for (const options of [
  { rotation: 0, userUnit: 1 },
  { rotation: 90, userUnit: 1 },
  { rotation: 180, userUnit: 2 },
  { rotation: 270, userUnit: 1 },
]) {
  test(`keeps highlights and selection on the ink at rotation ${options.rotation}, user unit ${options.userUnit}`, async ({
    page,
  }) => {
    await page.goto('/');
    await page
      .getByLabel('选择 PDF 文件', { exact: true })
      .setInputFiles({
        name: 'dense.pdf',
        mimeType: 'application/pdf',
        buffer: pdfFixture(1, { dense: true, ...options }),
      });
    await expect(page.locator('.textLayer span').filter({ hasText: 'Searchable' })).toBeAttached();
    await page.keyboard.press('ControlOrMeta+f');
    await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('Searchable text');
    await expect(page.locator('.search-count')).toHaveText('1 / 1 页');
    await expect.poll(() => page.locator('.search-highlights span').count()).toBeGreaterThan(1);
    const geometry = await page.locator('.pdf-page').evaluate((host) => {
      const origin = host.getBoundingClientRect();
      const text = [...host.querySelectorAll<HTMLElement>('.textLayer span')].find(
        (span) => span.textContent === 'Searchable',
      )!;
      const bounds = text.getBoundingClientRect();
      const highlight = host.querySelector('.search-highlights span')!.getBoundingClientRect();
      const canvas = host.querySelector('canvas')!;
      const context = canvas.getContext('2d')!;
      const sx = canvas.width / origin.width,
        sy = canvas.height / origin.height;
      const x = Math.max(0, Math.floor((highlight.left - origin.left) * sx));
      const y = Math.max(0, Math.floor((highlight.top - origin.top) * sy));
      const width = Math.max(1, Math.min(canvas.width - x, Math.floor(highlight.width * sx)));
      const height = Math.max(1, Math.min(canvas.height - y, Math.floor(highlight.height * sy)));
      const pixels = context.getImageData(x, y, width, height).data;
      let ink = 0;
      for (let index = 0; index < pixels.length; index += 4)
        if (pixels[index] < 100 && pixels[index + 3]) ink++;
      const selection = document.getSelection()!;
      selection.selectAllChildren(text);
      return {
        ink,
        inside:
          highlight.left >= bounds.left - 0.5 &&
          highlight.top >= bounds.top - 0.5 &&
          highlight.right <= bounds.right + 0.5 &&
          highlight.bottom <= bounds.bottom + 0.5,
        width: bounds.width,
        height: bounds.height,
      };
    });
    expect(geometry.inside).toBe(true);
    expect(geometry.ink).toBeGreaterThan(40);
    const selection = page.locator('.selection-highlights span').first();
    await expect(selection).toBeAttached();
    const selected = (await selection.boundingBox())!;
    expect(selected.width).toBeLessThanOrEqual(geometry.width + 1);
    expect(selected.height).toBeLessThanOrEqual(geometry.height + 1);
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('Searchable');
  });
}

test('supports precise percentage entry, a live slider, and gesture focal-point zoom', async ({ page }) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'zoom.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
  await expect(page.locator('.textLayer span').first()).toBeAttached();
  await revealReaderTools(page);
  await page.getByRole('button', { name: '调整缩放比例' }).click();
  const input = page.getByRole('textbox', { name: '缩放百分比' });
  await expect(input).toBeFocused();
  await input.fill('137.5');
  await input.press('Enter');
  await expect(page.locator('.pdf-page').first()).toHaveCSS('width', '841.5px');
  await page.getByRole('button', { name: '调整缩放比例' }).click();
  await input.fill('9999');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('150');
  await input.press('Enter');
  await page.getByRole('button', { name: '调整缩放比例' }).click();
  const slider = page.getByRole('slider', { name: '缩放滑条' });
  await slider.fill('180');
  await expect
    .poll(async () =>
      Math.abs(
        parseFloat(
          await page
            .locator('.pdf-page')
            .first()
            .evaluate((element) => getComputedStyle(element).width),
        ) - 1101.6,
      ),
    )
    .toBeLessThan(0.1);
  await expect(input).toHaveValue('180');
  await page.screenshot({ path: test.info().outputPath('zoom-popover.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '调整缩放', exact: true })).toHaveCount(0);

  const anchored = await page.evaluate(async () => {
    const scroller = document.querySelector('.reader-scroll')!;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const point = { x: 620, y: 330 };
    const anchor = () => {
      const rect = document.querySelector('.pdf-page')!.getBoundingClientRect();
      return {
        x: (point.x - rect.left) / rect.width,
        y: (point.y - rect.top) / rect.height,
        width: rect.width,
      };
    };
    const before = anchor();
    // A burst must accumulate rather than losing all but the last wheel event.
    for (let i = 0; i < 8; i++)
      scroller.dispatchEvent(
        new WheelEvent('wheel', {
          metaKey: true,
          deltaY: -2,
          clientX: point.x,
          clientY: point.y,
          cancelable: true,
        }),
      );
    await frame();
    await frame();
    const afterWheel = anchor();
    const gesture = (type: string, scale: number) => {
      const event = new Event(type, { cancelable: true });
      Object.assign(event, { scale, clientX: point.x, clientY: point.y });
      scroller.dispatchEvent(event);
    };
    gesture('gesturestart', 1);
    gesture('gesturechange', 1.2);
    // Duplicate wheel stream must not double-zoom the native gesture.
    scroller.dispatchEvent(
      new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: -20,
        clientX: point.x,
        clientY: point.y,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const afterPinch = anchor();
    gesture('gestureend', 1.2);
    return { before, afterWheel, afterPinch };
  });
  expect(anchored.afterWheel.width / anchored.before.width).toBeCloseTo(Math.exp(16 * 0.0015), 3);
  expect(anchored.afterPinch.width / anchored.afterWheel.width).toBeCloseTo(1.2, 3);
  expect(anchored.afterPinch.x).toBeCloseTo(anchored.before.x, 2);
  expect(anchored.afterPinch.y).toBeCloseTo(anchored.before.y, 2);
  await expect(page.locator('.textLayer span').first()).toBeAttached();
  await page.screenshot({ path: test.info().outputPath('zoom-controls.png') });
});

test('does not leave fit-width mode when an unchanged zoom editor is dismissed', async ({ page }) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'fit.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
  await expect(page.locator('.textLayer span').first()).toBeAttached();
  await revealReaderTools(page);
  await page.getByRole('button', { name: '调整缩放比例' }).click();
  await page.mouse.click(100, 90);
  await expect(page.locator('.zoom-popover')).toHaveCount(0);
  await page.setViewportSize({ width: 860, height: 680 });
  await expect(page.locator('.pdf-page').first()).toHaveCSS('width', '860px');
});

test('drag selection stays on a dense line instead of painting the adjacent line', async ({ page }) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({
      name: 'dense.pdf',
      mimeType: 'application/pdf',
      buffer: pdfFixture(1, { dense: true }),
    });
  const line = page.locator('.textLayer span').filter({ hasText: 'A white page.' });
  await expect(line).toBeAttached();
  const bounds = (await line.boundingBox())!;
  await page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toContain('A white page.');
  expect(await page.evaluate(() => document.getSelection()?.toString())).not.toContain('Searchable');
  await expect(page.locator('.selection-highlights span')).not.toHaveCount(0);
  for (const rect of await page.locator('.selection-highlights span').all()) {
    const box = (await rect.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(bounds.height + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
  }
});
