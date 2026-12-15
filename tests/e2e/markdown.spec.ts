import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function revealTools(page: Page) {
  const bounds = (await page.locator('.editor-shell').boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height - 3);
  await expect(page.locator('.note-tools')).toHaveCSS('opacity', '1');
}

async function openNote(page: Page, text: string) {
  await page.goto('/');
  await page.getByLabel('选择 PDF 文件', { exact: true }).setInputFiles({
    name: '正文.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(text),
  });
  await expect(page.locator('.live-block').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test('renders a read-only preview, then updates it alongside an editable source pane', async ({ page }) => {
  await openNote(page, '# 标题\n\n- [ ] 任务\n\n$x^2$\n\n| 列 |\n|---|\n| 内容 |\n\n末段');
  const editor = page.locator('.cm-content').first();
  await editor.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('ControlOrMeta+Shift+P');
  const preview = page.getByRole('article', { name: 'Markdown 预览' });
  await expect(editor).toBeHidden();
  await expect(preview.getByRole('heading')).toHaveText('标题');
  await expect(preview.locator('.katex')).toBeVisible();
  await expect(preview.locator('td')).toHaveText('内容');
  await expect(preview.getByRole('checkbox')).toBeDisabled();
  await page.getByLabel('返回编辑', { exact: true }).click();
  await expect(editor).toBeFocused();
  await page.mouse.move(300, 3);
  await page.getByLabel('分屏', { exact: true }).click();
  await page.getByRole('button', { name: '在右侧预览' }).click();
  await expect(preview).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText(' **新增**');
  await expect(preview.locator('strong')).toHaveText('新增');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(preview).not.toContainText('新增');
  await expect(preview).toContainText('末段');
});

// Click on the leading quarter of a real glyph, independently of the
// renderer's source maps. Verify the edit in the saved Markdown file.
async function glyph(page: Page, word: string) {
  return page.locator('.cm-content').evaluate((host, word) => {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.parentElement?.closest('.live-block') || t.parentElement.closest('a,button')) continue;
      const i = t.textContent!.indexOf(word);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(t, i);
      range.setEnd(t, i + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width * 0.25, y: rect.top + rect.height / 2 };
    }
    throw Error('Missing rendered text: ' + word);
  }, word);
}

async function savedText(page: Page) {
  await revealTools(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  return readFile(await (await download).path(), 'utf8');
}

for (const { name, paragraph, word } of [
  {
    name: 'soft-wrapped Chinese and an explicit newline',
    paragraph: `首行很短。\n${'这是一个手动换行之后又会自动换行的中文句子。'.repeat(4)}目标位置就在此处。`,
    word: '目标',
  },
  {
    name: 'an inline formula with repeated text',
    paragraph: '比较 $\\frac{目标}{\\sqrt{d_k}}$目标与原文。',
    word: '目标',
  },
  {
    name: 'a link label and hidden URL',
    paragraph: '请看[目标](https://example.org/目标 "目标")目标位置。',
    word: '目标',
  },
  {
    name: 'strong text, emoji and escapes',
    paragraph: '第一行。  \n**正文** 读📚 &amp; \\*符号\\* 后的目标。',
    word: '目标',
  },
  {
    name: 'an indented multi-line code block',
    paragraph: '    const word = "内容";\n    const second = "目标";',
    word: '目标',
  },
  {
    name: 'a quoted formula and inline code',
    paragraph: '> 参照上一段\n> $x^2$ 和 `目标` 之后才是目标位置。',
    word: '目标位置',
  },
]) {
  test(`places preview edits at the source character after ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 720 });
    const source = `开头\n\n${paragraph}\n\n末尾`;
    await openNote(page, source);
    const point = await glyph(page, word);
    if (paragraph.includes('自动换行')) expect(point.y - (await glyph(page, '这是')).y).toBeGreaterThan(30);
    if (paragraph.includes('https:')) await expect(page.locator('.live-block a')).toHaveText('目标');
    if (paragraph.includes('$')) {
      await page.locator('.live-block .formula').click();
      await expect(page.getByRole('dialog', { name: '公式' })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await page.mouse.click(point.x, point.y);
    await page.keyboard.insertText('【插入】');
    const pos = source.lastIndexOf(word);
    expect(await savedText(page)).toBe(source.slice(0, pos) + '【插入】' + source.slice(pos));
  });
}

test('a hidden toolbar lets a bottom-line click edit the text under its buttons', async ({ page }) => {
  const source = `开头\n\n${'正文段落\n\n'.repeat(10)}这里要在工具栏下面直接点击目标文字。\n\n${'下面还有正文\n\n'.repeat(10)}`;
  await openNote(page, source);
  const tools = page.locator('.note-tools');
  await revealTools(page);
  await page.mouse.move(250, 125);
  await expect(tools).toHaveCSS('opacity', '0');
  const bar = (await tools.boundingBox())!;
  const start = await glyph(page, '目标');
  await page
    .locator('.cm-scroller')
    .evaluate((node, delta) => (node.scrollTop += delta), start.y - bar.y - bar.height / 2);
  const { x, y } = await glyph(page, '目标');
  expect(x).toBeGreaterThan(bar.x);
  expect(x).toBeLessThan(bar.x + bar.width);
  expect(y).toBeGreaterThan(bar.y);
  expect(y).toBeLessThan(bar.y + bar.height);
  await page.mouse.move(x, y);
  await expect(tools).toHaveCSS('pointer-events', 'none');
  expect(
    await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.live-block'), { x, y }),
  ).toBe(true);
  await page.mouse.click(x, y);
  await page.keyboard.insertText('【底部】');
  expect(await savedText(page)).toBe(source.replace('目标', '【底部】目标'));
});

test('Markdown editing, math preview, search, lossless save and restart', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const original = '\ufeff# 中文\r\n\r\n$$\\sum_{i=1}^n x_i$$\r\n\r\n- [x] 保留\r\n\r\n末段';
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: '数学.md', mimeType: 'text/markdown', buffer: Buffer.from(original) });
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('末段');
  await editor.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.insertText('继续');
  await expect(page.locator('.live-block .katex')).toBeVisible();
  await page.screenshot({ path: info.outputPath('note.png') });
  await revealTools(page);
  await page.getByText('源码', { exact: true }).click();
  await expect(editor).toContainText('$$\\sum');
  await page.getByText('查找替换', { exact: true }).click();
  await expect(page.locator('.cm-search')).toBeVisible();
  await page.keyboard.press('Escape');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  expect(await readFile(await (await saved).path(), 'utf8')).toBe(original + '继续');
  await page.reload();
  await expect(editor).toContainText('末段继续');
  await revealTools(page);
  await page.getByText('即时预览', { exact: true }).click();
  await expect(page.locator('.live-block .katex')).toBeVisible();
  await page.mouse.move(300, 3);
  await page.getByRole('button', { name: '新建 Markdown' }).click();
  await expect(editor).not.toContainText('末段');
  await page.keyboard.insertText('另一份');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '数学.md', exact: true }).click();
  await expect(editor).toContainText('末段继续');
  expect(errors).toEqual([]);
});
