import { test, expect } from '@playwright/test';
import { colorFixture, pdfFixture } from '../fixture';

test('recolors vector paper, text and transparency groups while preserving embedded RGB images', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'colors.pdf', mimeType: 'application/pdf', buffer: colorFixture() });
  await expect(page.locator('.textLayer')).toContainText('Readable paper');
  const line = page.locator('.textLayer span').filter({ hasText: 'Readable paper' });
  const geometry = await line.boundingBox();
  const sample = () =>
    page.locator('.pdf-page canvas').evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!;
      const at = (x: number, y: number) => [
        ...context.getImageData(
          Math.floor((x / 612) * canvas.width),
          Math.floor(((792 - y) / 792) * canvas.height),
          1,
          1,
        ).data,
      ];
      const brightPixels = (x: number, y: number, w: number, h: number) => {
        const image = context.getImageData(
          Math.floor((x / 612) * canvas.width),
          Math.floor(((792 - y) / 792) * canvas.height),
          Math.floor((w / 612) * canvas.width),
          Math.floor((h / 792) * canvas.height),
        );
        let count = 0;
        for (let i = 0; i < image.data.length; i += 4)
          if (image.data[i] > 210 && image.data[i + 1] > 210 && image.data[i + 2] > 210) count++;
        return count;
      };
      return {
        paper: at(10, 780),
        group: at(65, 475),
        red: at(100, 570),
        blue: at(220, 570),
        images: [at(120, 290), at(240, 290), at(120, 230), at(240, 230)],
        ink: brightPixels(60, 725, 200, 30),
        groupInk: brightPixels(70, 455, 100, 25),
        globalCanvasUntouched: CanvasRenderingContext2D.prototype.fillRect
          .toString()
          .includes('[native code]'),
      };
    });
  const original = await sample();
  expect(original.images).toEqual([
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
  ]);
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect.poll(async () => (await sample()).paper).toEqual([30, 30, 30, 255]);
  const dark = await sample();
  expect(dark.group).toEqual([30, 30, 30, 255]);
  expect(dark.ink).toBeGreaterThan(100);
  expect(dark.groupInk).toBeGreaterThan(50);
  expect(dark.images).toEqual(original.images);
  expect(dark.red[0]).toBe(255);
  expect(dark.red[0]).toBeGreaterThan(dark.red[1] * 1.5);
  expect(dark.blue[2]).toBeGreaterThan(dark.blue[0]);
  expect(dark.globalCanvasUntouched).toBe(true);
  expect(await line.boundingBox()).toEqual(geometry);
  const selected = await line.evaluate((span) => {
    document.getSelection()!.selectAllChildren(span);
    return document.getSelection()!.toString();
  });
  expect(selected).toBe('Readable paper');
  await page.screenshot({ path: test.info().outputPath('night-colors.png') });
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect.poll(async () => (await sample()).paper).toEqual([255, 255, 255, 255]);
  const restored = await sample();
  expect(restored.images).toEqual(original.images);
  expect(restored.red).toEqual(original.red);
  expect(restored.blue).toEqual(original.blue);
  expect(restored.group).toEqual(original.group);
});

test('keeps dark pages and thumbnails synchronized through rotation, zoom and rapid toggles', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({
      name: 'rotated.pdf',
      mimeType: 'application/pdf',
      buffer: pdfFixture(2, { userUnit: 2, rotation: 90 }),
    });
  await expect(page.locator('.textLayer').first()).toContainText('Quiet reading');
  await page.keyboard.press('ControlOrMeta+Shift+D');
  const pixels = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((canvas: HTMLCanvasElement) =>
        canvas.width ? [...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data] : [],
      );
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect.poll(() => pixels('.pdf-page canvas.ready')).toEqual([30, 30, 30, 255]);
  await expect.poll(() => pixels('.thumbnail canvas.ready')).toEqual([30, 30, 30, 255]);
  await expect(page.locator('.reader-scroll')).toHaveCSS('background-color', 'rgb(20, 20, 20)');
  await expect(page.locator('.pdf-page').first()).toHaveCSS('background-color', 'rgb(30, 30, 30)');
  await page.keyboard.press('ControlOrMeta+=');
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect.poll(() => pixels('.pdf-page canvas.ready')).toEqual([30, 30, 30, 255]);
  await expect(page.locator('.textLayer').first()).toContainText('Quiet reading');
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('words.');
  await expect(page.locator('.search-highlights span').first()).toHaveCSS(
    'background-color',
    'rgb(255, 223, 101)',
  );
  await expect(page.locator('.search-highlights').first()).toHaveCSS('mix-blend-mode', 'normal');
});
