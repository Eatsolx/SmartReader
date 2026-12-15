import { test, expect } from '@playwright/test';
import { pdfFixture } from '../fixture';

test('tiles PDFs recursively, focuses neighbors and preserves independent pages through layout changes', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件', { exact: true }).setInputFiles({
    name: 'Paper.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFixture(12),
  });
  await expect(page.locator('.pdf-page canvas.ready').first()).toBeVisible();
  await page.getByRole('button', { name: '提高比例' }).click();
  const split = page.getByRole('button', { name: '分屏', exact: true });
  await split.click();
  await page.getByRole('button', { name: /向左分屏/ }).click();
  const panes = page.locator('.reading-pane');
  const active = page.locator('.reading-pane.active');
  const pageField = page.getByLabel('页码', { exact: true });
  await expect(panes).toHaveCount(2);
  await active.getByText('继续阅读当前文档').click();
  const overflow = () =>
    page
      .locator('.reader-scroll')
      .evaluateAll((nodes) => nodes.map((node) => node.scrollWidth - node.clientWidth));
  await expect.poll(overflow).toEqual([0, 0]);
  await page.mouse.move(520, 778);
  await pageField.fill('4');
  await pageField.press('Enter');
  await expect(page.locator('.window-location')).toContainText('第 4 页');
  await page.keyboard.press('ControlOrMeta+Alt+Shift+ArrowDown');
  await expect(panes).toHaveCount(3);
  await expect(pageField).toHaveValue('4');
  const [top, bottom, right] = await panes.evaluateAll((nodes) =>
    nodes.map((el) => el.getBoundingClientRect().toJSON()),
  );
  expect(bottom.x).toBe(top.x);
  expect(bottom.y).toBeGreaterThan(top.bottom);
  expect(right.x).toBeGreaterThan(top.right);
  expect(right.height).toBeGreaterThan(top.height + bottom.height);
  await page.mouse.move(520, 778);
  await pageField.fill('8');
  await pageField.press('Enter');
  await expect(page.locator('.window-location')).toContainText('第 8 页');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowUp');
  await expect(pageField).toHaveValue('4');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  await expect(pageField).toHaveValue('1');
  const divider = page.getByRole('separator', { name: '调整左右分屏' });
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x - 3, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 85, box.y + 15, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await panes.first().boundingBox())!.width).toBeGreaterThan(top.width + 65);
  await expect.poll(overflow).toEqual([0, 0, 0]);
  await divider.dblclick();
  await expect.poll(async () => (await panes.first().boundingBox())!.width).toBe(top.width);
  await page.screenshot({ path: test.info().outputPath('tiles.png') });
  await page.keyboard.press('ControlOrMeta+N');
  await expect(active.locator('.cm-content')).toBeFocused();
  await page.keyboard.type('Shared note');
  await page.keyboard.press('ControlOrMeta+Alt+Shift+ArrowUp');
  await expect(panes).toHaveCount(4);
  await page.keyboard.type(' in two panes');
  await expect(page.locator('.cm-content')).toHaveText([
    'Shared note in two panes',
    'Shared note in two panes',
  ]);
  await split.click();
  await page.getByRole('button', { name: '关闭当前分屏' }).click();
  await expect(panes).toHaveCount(3);
  await expect(active.locator('.cm-content')).toContainText('Shared note in two panes');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowLeft');
  await expect(pageField).toHaveValue('4');
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  await page.getByLabel('切换当前分屏文档').click();
  await active.getByRole('button', { name: 'Paper.pdf' }).click();
  await expect(active.locator('.reader-scroll')).toBeVisible();
  await expect(pageField).toHaveValue('1');
  await panes
    .nth(1)
    .locator('.reader-scroll')
    .click({ position: { x: 20, y: 35 } });
  await expect(pageField).toHaveValue('8');
  await split.click();
  await page.getByRole('button', { name: '仅保留当前分屏' }).click();
  await expect(panes).toHaveCount(1);
  await expect(page.locator('.window-location')).toContainText('第 8 页');
  await expect(page.locator('.document-tab')).toHaveCount(2);
});

test('selects a document inside the new pane and navigates to visible tabs without replacing them', async ({
  page,
}) => {
  await page.goto('/');
  for (const name of ['First.pdf', 'Second.pdf']) {
    await page
      .getByLabel('选择 PDF 文件', { exact: true })
      .setInputFiles({ name, mimeType: 'application/pdf', buffer: pdfFixture(5) });
    await expect(page.locator('.window-location')).toContainText(name);
  }
  await page.getByLabel('分屏', { exact: true }).click();
  await page.getByRole('button', { name: /向右分屏/ }).click();
  const picker = page.getByRole('group', { name: '选择分屏文档' });
  await picker.getByRole('button', { name: 'First.pdf' }).click();
  const panes = page.locator('.reading-pane');
  await expect(page.locator('.window-location')).toContainText('First.pdf');
  await page.locator('.document-tab').getByRole('button', { name: 'Second', exact: true }).click();
  await expect(panes.first()).toHaveClass(/active/);
  await panes
    .last()
    .locator('.reader-scroll')
    .click({ position: { x: 20, y: 35 } });
  await expect(page.locator('.window-location')).toContainText('First.pdf');
  await page.getByLabel('切换当前分屏文档').click();
  await picker.getByRole('button', { name: '新建 Markdown' }).click();
  await expect(panes.last().locator('.cm-content')).toBeFocused();
  await expect(panes.first().locator('.reader-scroll')).toBeVisible();
});

test('PDF fills the viewport beneath the toolbar and fits below it in whole-page mode', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件', { exact: true }).setInputFiles({
    name: 'Quiet.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFixture(3),
  });
  await expect(page.locator('.pdf-page canvas.ready').first()).toBeVisible();
  const bar = page.locator('.workspace-chrome');
  const paper = page.locator('.pdf-page').first();
  await page.mouse.move(740, 630);
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(bar.locator('.window-location')).toContainText('第 1 页，共 3 页');
  const before = (await paper.boundingBox())!;
  expect(before).toMatchObject({ x: 0, y: 0, width: page.viewportSize()!.width });
  expect(await page.locator('.reader-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.mouse.move(600, 3);
  expect(await paper.boundingBox()).toEqual(before);
  await page.locator('.reader-scroll').evaluate((el) => {
    el.scrollTop = 250;
  });
  const fit = bar.getByRole('button', { name: '切换适应宽度或页面' });
  await fit.click();
  const inset = (await paper.boundingBox())!;
  expect(inset.y).toBeGreaterThanOrEqual((await bar.boundingBox())!.height);
  expect(inset.y + inset.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await fit.click();
  expect(await paper.boundingBox()).toEqual(before);
  await bar.getByRole('button', { name: '降低比例' }).click();
  await expect.poll(async () => (await paper.boundingBox())!.width).toBeLessThan(before.width);
  await bar.getByRole('button', { name: '切换侧边栏' }).click();
  await expect(page.locator('.sidebar')).toBeVisible();
  await bar.getByRole('button', { name: '查找正文' }).click();
  await expect(page.getByRole('textbox', { name: '查找文档' })).toBeFocused();
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: '专注阅读' }).click();
  await page.mouse.move(740, 630);
  await expect(bar).toHaveCSS('opacity', '0');
  expect((await page.locator('.reading-workspace').boundingBox())!.y).toBe(0);
});

test('keeps independent document tabs, reading positions and the old PDF when a replacement fails', async ({
  page,
}) => {
  await page.goto('/');
  const open = async (name: string, pages: number) => {
    await page
      .getByLabel('选择 PDF 文件', { exact: true })
      .setInputFiles({ name, mimeType: 'application/pdf', buffer: pdfFixture(pages) });
    await expect(page.locator('.document-tab.active')).toContainText(name.replace('.pdf', ''));
  };
  await open('Document A.pdf', 12);
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.locator('.reader-scroll').evaluate((el) => {
    el.scrollTop = 1800;
    el.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(300);
  const position = await page.locator('.reader-scroll').evaluate((el) => el.scrollTop);
  await open('Document B.pdf', 3);
  await expect.poll(() => page.locator('.reader-scroll').evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.locator('.document-tab')).toHaveCount(2);
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: 'Document A', exact: true }).click();
  await expect
    .poll(() => page.locator('.reader-scroll').evaluate((el) => el.scrollTop))
    .toBeCloseTo(position, 0);
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await expect(page.locator('.error-notice')).toBeVisible();
  await expect(page.locator('.document-tab.active')).toContainText('Document A');
  await expect(page.locator('.document-tab')).toHaveCount(2);
  await expect(page.locator('.pdf-page canvas.ready').first()).toBeVisible();
  await page.locator('.error-notice').getByRole('button', { name: '关闭', exact: true }).click();
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '关闭标签 Document A.pdf', exact: true }).click();
  await expect(page.locator('.document-tab.active')).toContainText('Document B');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '关闭标签 Document B.pdf', exact: true }).click();
  await expect(page.locator('.library-page')).toBeVisible();
  await expect(page.locator('.document-tab')).toHaveCount(0);
});

test('uses one inspector, explicit focus mode and an opt-in native expansion preference', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Reading.pdf', mimeType: 'application/pdf', buffer: pdfFixture(3) });
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '切换资料检查器', exact: true }).click();
  await expect(page.locator('.document-inspector')).toContainText('Reading.pdf');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await expect(page.locator('.ai-panel')).toBeVisible();
  await expect(page.locator('.document-inspector')).toHaveCount(0);
  const workspaceTop = (await page.locator('.reading-workspace').boundingBox())!.y;
  expect((await page.locator('.ai-panel').boundingBox())!.y).toBe(workspaceTop);
  expect((await page.locator('.chat-header').boundingBox())!.y).toBe(workspaceTop);
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '专注阅读', exact: true }).click();
  await expect(page.locator('.ai-panel')).toBeHidden();
  await expect(page.getByRole('button', { name: '退出专注阅读 ⌘\\', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('reading-focus.png') });
  await page.getByRole('button', { name: '退出专注阅读 ⌘\\', exact: true }).click();
  await expect(page.locator('.ai-panel')).toBeVisible();
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await page.getByRole('button', { name: '阅读与偏好', exact: true }).click();
  const expansion = page.getByLabel('自动扩展窗口', { exact: true });
  await expect(expansion).not.toBeChecked();
  await expansion.check();
  expect(await page.evaluate(() => localStorage.getItem('smartreader-next.auto-expand'))).toBe('true');
  await page.getByRole('button', { name: /完成/ }).click();
  await page.mouse.move(500, 400);
  await page.screenshot({ path: test.info().outputPath('reading-workspace-light.png') });
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '切换外观', exact: true }).click();
  await page.mouse.move(500, 400);
  await expect
    .poll(() =>
      page
        .locator('.pdf-page canvas.ready')
        .first()
        .evaluate((canvas) =>
          Array.from((canvas as HTMLCanvasElement).getContext('2d')!.getImageData(5, 5, 1, 1).data).slice(
            0,
            3,
          ),
        ),
    )
    .toEqual([30, 30, 30]);
  await page.screenshot({ path: test.info().outputPath('reading-workspace-dark.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 680, height: 760 });
  await expect(page.locator('.ai-panel')).toBeVisible();
  const reader = await page.locator('.reader-scroll').boundingBox(),
    chat = await page.locator('.ai-panel').boundingBox();
  expect(reader!.width).toBeGreaterThan(300);
  expect(reader!.x + reader!.width).toBeLessThanOrEqual(chat!.x + 1);
  await page.screenshot({ path: test.info().outputPath('reading-workspace-narrow.png') });
});
