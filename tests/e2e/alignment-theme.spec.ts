import { expect, test, type Locator } from '@playwright/test';
import { pdfFixture } from '../fixture';
import { revealReaderTools } from './reader-tools';

// Computed color-mix() serializes differently in WebKit and Chromium.
async function expectDarkSurface(surface: Locator, pseudo = '') {
  const [r, g, b, alpha] = await surface.evaluate((el, pseudo) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(el, pseudo || null).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, pseudo);
  expect(Math.max(r, g, b)).toBeLessThan(80);
  expect(alpha).toBeGreaterThan(128);
}

test('the web lens bends the PDF at the rim and follows scroll without modifying the page', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'lens.pdf', mimeType: 'application/pdf', buffer: pdfFixture(3) });
  const paper = page.locator('.pdf-page canvas.ready').first();
  await expect(paper).toBeVisible();
  const lens = page.locator('.preview-scale canvas.refraction');
  await page.locator('.reader-scroll').evaluate((el) => {
    el.scrollTop = 180;
  });
  await expect(lens).toBeAttached();
  await paper.evaluate((canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const top = document.querySelector('.preview-scale')!.getBoundingClientRect().top - rect.top;
    const ctx = canvas.getContext('2d')!;
    ctx.save();
    ctx.scale(canvas.width / rect.width, canvas.height / rect.height);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, top - 2, rect.width, 44);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(0, top + 5, rect.width, 7);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, top + 50, rect.width, 44);
    ctx.restore();
    canvas.dispatchEvent(new Event('paperpaint', { bubbles: true }));
  });
  const sample = (y: number) =>
    lens.evaluate(
      (el: HTMLCanvasElement, y) =>
        [...el.getContext('2d')!.getImageData(Math.floor(el.width / 2), y, 1, 1).data].slice(0, 3),
      y,
    );
  await expect.poll(() => sample(1)).toEqual([0, 0, 255]);
  expect(await sample(17)).toEqual([255, 0, 0]);
  await page.locator('.reader-scroll').evaluate((el) => {
    el.scrollTop += 52;
  });
  await expect.poll(() => sample(1)).toEqual([0, 255, 0]);
  await page.emulateMedia({ contrast: 'more' });
  await expect(lens).toHaveCount(0);
});

test('glass switches live, persists and respects increased contrast', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await page.getByText('阅读与偏好', { exact: true }).first().click();
  const material = page.getByLabel('液态玻璃', { exact: true });
  const blur = () =>
    page
      .locator('.workspace-actions')
      .first()
      .evaluate((el) => getComputedStyle(el, '::before').backdropFilter);
  await expect(material).toHaveValue('regular');
  const standard = await blur();
  expect(standard).toContain('blur(');
  await material.selectOption('clear');
  await expect.poll(blur).not.toBe(standard);
  expect(await blur()).toContain('blur(');
  await page.emulateMedia({ contrast: 'more' });
  await expect.poll(blur).toBe('none');
  await expect(page.locator('.settings-dialog')).toHaveCSS('backdrop-filter', 'none');
  await page.emulateMedia({ contrast: 'no-preference' });
  await expect.poll(blur).toContain('blur(');
  await material.selectOption('solid');
  await expect.poll(blur).toBe('none');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-glass', 'solid');
  expect(await blur()).toBe('none');
});

// These assertions compare BOTH ends of the LAST word with independently read
// canvas pixels. Merely finding some ink inside a highlight missed the old bug.
for (const baseFont of ['Helvetica', 'Times-Roman', 'Courier'] as const) {
  for (const language of [undefined, 'en-US']) {
    test(`aligns the last word with actual ${baseFont} ink, language ${language ?? 'unspecified'}`, async ({
      page,
    }) => {
      await page.goto('/');
      await page
        .getByLabel('选择 PDF 文件', { exact: true })
        .setInputFiles({
          name: 'alignment.pdf',
          mimeType: 'application/pdf',
          buffer: pdfFixture(1, { baseFont, language }),
        });
      const line = page.locator('.textLayer span').filter({ hasText: 'words.' });
      await expect(line).toBeAttached();
      await expect(line.locator('..')).toHaveAttribute('lang', language ?? '');
      await page.keyboard.press('ControlOrMeta+f');
      await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('words.');
      const highlight = page.locator('.search-highlights span');
      await expect(highlight).toHaveCount(1);
      const measured = await line.evaluate((span, font) => {
        const paper = span.closest('.pdf-page')!,
          origin = paper.getBoundingClientRect();
        const canvas = paper.querySelector('canvas')!,
          context = canvas.getContext('2d')!;
        const bounds = span.getBoundingClientRect(),
          sx = canvas.width / origin.width,
          sy = canvas.height / origin.height;
        const height = Math.floor(bounds.height * sy),
          y = Math.floor((bounds.top - origin.top) * sy);
        const pixels = context.getImageData(0, y, canvas.width, height).data;
        const columns = new Uint8Array(canvas.width);
        for (let x = 0; x < canvas.width; x++)
          for (let row = 0; row < height; row++) {
            const i = (row * canvas.width + x) * 4;
            if (pixels[i] < 100 && pixels[i + 3]) {
              columns[x] = 1;
              break;
            }
          }
        let end = columns.length - 1;
        while (end > 0 && !columns[end]) end--;
        let start = end,
          blank = 0;
        // At full width the gap before the Times period can reach 4px.
        // Separate words using the rendered em size, not a fixed pixel gap.
        const space = Math.ceil(bounds.height * sx * (font === 'Courier' ? 0.5 : 0.22));
        for (let x = end; x >= 0; x--) {
          if (columns[x]) {
            start = x;
            blank = 0;
          } else if (++blank >= space) break;
        }
        const hit = paper.querySelector('.search-highlights span')!.getBoundingClientRect();
        const range = document.createRange(),
          node = span.firstChild!;
        range.setStart(node, span.textContent!.indexOf('words.'));
        range.setEnd(node, span.textContent!.length);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        return {
          inkLeft: start / sx + origin.left,
          inkRight: (end + 1) / sx + origin.left,
          left: hit.left,
          right: hit.right,
          lineRight: bounds.right,
          height: hit.height,
          lineHeight: bounds.height,
        };
      }, baseFont);
      expect(Math.abs(measured.left - measured.inkLeft)).toBeLessThan(4);
      // A monospaced full stop has a half-cell right side-bearing, not drift.
      const rightBearing = baseFont === 'Courier' ? 5 : 4;
      expect(Math.abs(measured.right - measured.inkRight)).toBeLessThan(rightBearing);
      // WebKit rounds the span's layout box to 1/64px, independently of
      // the actual glyph and Range edges tested above and below.
      expect(Math.abs(measured.lineRight - measured.inkRight)).toBeLessThan(rightBearing + 1 / 64);
      expect(measured.height).toBeLessThanOrEqual(measured.lineHeight + 1);
      await expect(page.locator('.selection-highlights span')).toHaveCount(1);
      const selected = (await page.locator('.selection-highlights span').boundingBox())!;
      expect(Math.abs(selected.x - measured.inkLeft)).toBeLessThan(4);
      expect(Math.abs(selected.x + selected.width - measured.inkRight)).toBeLessThan(rightBearing);
      expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('words.');
      // Drag using the bitmap edges, not the text span's (possibly wrong) box.
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.getSelection()?.removeAllRanges());
      const bounds = (await line.boundingBox())!;
      await page.mouse.move(measured.inkLeft, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(measured.inkRight + 10, bounds.y + bounds.height / 2, { steps: 10 });
      await page.mouse.up();
      expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('words.');
      await page.evaluate(() => document.getSelection()?.removeAllRanges());
      // At the final dot's ink, the nearest caret can be before or after the
      // punctuation. Either is valid; another line (or no text) is not.
      await page.mouse.move(measured.inkRight - 1, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(measured.inkLeft, bounds.y + bounds.height / 2, { steps: 10 });
      await page.mouse.up();
      expect(await page.evaluate(() => document.getSelection()?.toString())).toMatch(/^words\.?$/);
    });
  }
}

test('selection-tail guard preserves forward and backward multi-line copy', async ({ page }) => {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'selection.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1) });
  const first = page.locator('.textLayer span').filter({ hasText: 'A white page.' });
  const last = page.locator('.textLayer span').filter({ hasText: 'Searchable text and selectable words.' });
  await expect(last).toBeAttached();
  const a = (await first.boundingBox())!,
    b = (await last.boundingBox())!;
  for (const reverse of [false, true]) {
    await page.evaluate(() => document.getSelection()?.removeAllRanges());
    const from = reverse
      ? { x: b.x + b.width - 1, y: b.y + b.height / 2 }
      : { x: a.x + 1, y: a.y + a.height / 2 };
    const to = reverse
      ? { x: a.x + 1, y: a.y + a.height / 2 }
      : { x: b.x + b.width + 12, y: b.y + b.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 16 });
    await page.mouse.up();
    const text = await page.evaluate(() => document.getSelection()?.toString());
    expect(text).toContain('A white page. Nothing in the way.');
    expect(text).toContain('Searchable text and selectable words.');
    expect(text).not.toContain('Go to page 3.');
  }
});

test('remembers dark reading colors without changing text geometry and restores original paper', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '切换外观', exact: true }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(28, 28, 28)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'theme.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1) });
  const line = page.locator('.textLayer span').first();
  await expect(line).toBeAttached();
  await revealReaderTools(page);
  await expectDarkSurface(page.locator('.toolbar'), '::before');
  await page.getByRole('button', { name: '显示缩略图' }).click();
  await expectDarkSurface(page.locator('.sidebar'));
  const pixels = await page
    .locator('.pdf-page canvas')
    .evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]);
  expect(pixels).toEqual([30, 30, 30, 255]);
  await expect
    .poll(() =>
      page
        .locator('.thumbnail canvas')
        .first()
        .evaluate((canvas: HTMLCanvasElement) =>
          canvas.width ? [...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data] : [],
        ),
    )
    .toEqual([30, 30, 30, 255]);
  await page.keyboard.press('ControlOrMeta+f');
  await expectDarkSurface(page.locator('.search-panel'));
  await page.getByRole('textbox', { name: '查找文档', exact: true }).fill('words.');
  await expect(page.locator('.search-highlights span')).toHaveCSS('background-color', 'rgb(255, 223, 101)');
  // Opening a real sidebar now intentionally reflows the PDF viewport. Theme
  // changes, unlike panel layout changes, must leave its text geometry intact.
  const geometry = () =>
    line.evaluate((span) => {
      const text = span.getBoundingClientRect(),
        paper = span.closest('.pdf-page')!.getBoundingClientRect();
      return { x: text.x - paper.x, y: text.y - paper.y, width: text.width, height: text.height };
    });
  const before = await geometry();
  await page.screenshot({ path: test.info().outputPath('dark-reader.png') });
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect
    .poll(() =>
      page
        .locator('.pdf-page canvas')
        .evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]),
    )
    .toEqual([255, 255, 255, 255]);
  expect(await geometry()).toEqual(before);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
