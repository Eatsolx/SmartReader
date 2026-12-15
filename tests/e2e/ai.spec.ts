import { test, expect, type Page } from '@playwright/test';
import { pdfFixture } from '../fixture';
const endpoint = 'https://mock.smartreader.test/v1';
function answer(text: string) {
  return {
    contentType: 'text/event-stream',
    body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
  };
}
test('two live papers, independent cancellation, queued follow-ups and cited math into a linked note', async ({
  page,
}, info) => {
  const requests: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => (release = resolve));
  await page.route(`${endpoint}/**`, async (route) => {
    const body = route.request().postData() ?? '';
    requests.push(body);
    if (body.includes('Question Alpha')) await blocked;
    await route.fulfill(answer('**推导** [p.1]\n\n$$\\frac{1}{\\sqrt{d_k}}$$'));
  });
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('Question Alpha');
  await input.press('Enter');
  await approve(page);
  await expect.poll(() => requests.length).toBe(1);
  await input.fill('Queue Alpha');
  await input.press('Enter');
  await expect(page.locator('.queue-item')).toContainText('Queue Alpha');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Beta.pdf', mimeType: 'application/pdf', buffer: pdfFixture(3) });
  await expect(page.locator('.document-tab.active')).toContainText('Beta');
  await input.fill('Question Beta');
  await input.press('Enter');
  await expect(page.locator('.formula .katex')).toBeVisible();
  expect(requests[1]).not.toContain('Question Alpha');
  expect(requests[1]).not.toContain('[p.12]');
  await page.mouse.move(400, 400);
  await page.screenshot({ path: info.outputPath('paper.png') });
  await page.locator('.formula').click();
  await expect(page.getByRole('dialog', { name: '公式' }).locator('pre')).toHaveText(
    '\\frac{1}{\\sqrt{d_k}}',
  );
  await page.getByRole('dialog', { name: '公式' }).getByText('关闭').click();
  await page.locator('.page-citation').click();
  await page.getByText('插入笔记', { exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Beta.pdf');
  await expect(page.locator('.cm-content')).toContainText('\\frac');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: 'AI paper', exact: true }).click();
  await expect(page.locator('.queue-item')).toContainText('Queue Alpha');
  await page.getByRole('button', { name: '撤回' }).click();
  await page.getByRole('button', { name: '停止' }).click();
  await expect(page.locator('.chat-message').last()).toContainText('已停止');
  release();
  expect(requests).toHaveLength(2);
});
test('queues a question with its own reading position and exports a reply from the context menu', async ({
  page,
}) => {
  const requests: string[] = [];
  let release!: () => void;
  const first = new Promise<void>((resolve) => (release = resolve));
  await page.route(`${endpoint}/**`, async (route) => {
    requests.push(route.request().postData() ?? '');
    if (requests.length === 1) await first;
    await route.fulfill(answer(`第 ${requests.length} 次回答`));
  });
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('第一问');
  await input.press('Enter');
  await approve(page);
  await expect.poll(() => requests.length).toBe(1);
  const turn = async (n: number) => {
    await page.locator('.reader-scroll').evaluate((el, n) => {
      const target = el.querySelector<HTMLElement>(`.pdf-page[data-page="${n}"]`)!;
      target.scrollIntoView({ block: 'start' });
    }, n);
    await expect(page.getByLabel('页码', { exact: true })).toHaveValue(String(n));
  };
  await turn(3);
  await input.fill('当前页的论据？');
  await input.press('Enter');
  await expect(page.locator('.queue-item')).toContainText('当前页的论据');
  await turn(5);
  release();
  const reply = page.getByRole('article', { name: 'AI 回复' }).last();
  await expect(reply).toContainText('第 2 次回答');
  expect(requests[1]).toContain('当前阅读页：3');
  await reply.locator('.message-body').click({ button: 'right' });
  const download = page.waitForEvent('download');
  await reply.locator('.message-actions').getByText('导出回答').click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
});
test('keeps named page citations bound to the referenced paper after insertion in a note', async ({
  page,
}) => {
  await page.route(`${endpoint}/**`, (route) =>
    route.fulfill(answer('比较 [AI paper.pdf:p.2] 和 [p.2]。\n\n结论。')),
  );
  await setup(page);
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Beta.pdf', mimeType: 'application/pdf', buffer: pdfFixture(4) });
  await expect(page.locator('.document-tab.active')).toContainText('Beta');
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('对比 @');
  await page.getByRole('option', { name: '@ AI paper.pdf' }).click();
  await page.getByTitle('预览 AI paper.pdf').click();
  const preview = page.getByRole('dialog', { name: 'AI paper.pdf' });
  await expect(preview).toContainText('[p.12]');
  await preview.getByText('关闭').click();
  await input.press('Enter');
  await approve(page);
  await page.getByText('插入笔记', { exact: true }).click();
  const note = page.locator('.editor-shell');
  await note.getByText('[AI paper.pdf:p.2]', { exact: true }).click();
  await expect(page.locator('.document-tab.active')).toContainText('AI paper');
  await expect(page.getByLabel('页码', { exact: true })).toHaveValue('2');
  await page.mouse.move(450, 2);
  await page.getByText('返回出处', { exact: true }).click();
  await note.getByText('[p.2]', { exact: true }).click();
  await expect(page.locator('.document-tab.active')).toContainText('Beta');
  await expect(page.getByLabel('页码', { exact: true })).toHaveValue('2');
});
test('edits only the approved Markdown selection and undo restores the source', async ({ page }) => {
  await page.route(`${endpoint}/**`, (route) => route.fulfill(answer('Revised passage')));
  await setup(page);
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Draft.md', mimeType: 'text/markdown', buffer: Buffer.from('Original passage') });
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('Original passage');
  await editor.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+Shift+a');
  await expect(page.locator('.draft-attachments')).toContainText('第 1 段');
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('Rewrite');
  await input.press('Enter');
  await approve(page);
  await page.getByText('预览修改', { exact: true }).click();
  await page.getByRole('button', { name: '拒绝' }).click();
  await expect(editor).toContainText('Original passage');
  await page.getByText('预览修改', { exact: true }).click();
  await page.getByRole('button', { name: '接受修改' }).click();
  await expect(editor).toContainText('Revised passage');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toContainText('Original passage');
  await editor.press('ArrowRight');
  await page.keyboard.insertText('!');
  await page.getByText('预览修改', { exact: true }).click();
  await page.getByRole('button', { name: '接受修改' }).click();
  await expect(page.getByRole('alert')).toContainText('原文已变化');
});
test('keeps document drafts independent while a previous document reply continues in the background', async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  let received = false;
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    received = true;
    await pending;
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"Original document answer [p.1]"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await setup(page);
  await page.getByLabel('聊天输入', { exact: true }).fill('Question for A');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await approve(page);
  await expect.poll(() => received).toBe(true);
  await page.getByLabel('聊天输入', { exact: true }).fill('A draft remains');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'Other B.pdf', mimeType: 'application/pdf', buffer: pdfFixture(3) });
  await expect(page.locator('.document-tab.active')).toContainText('Other B');
  await expect(page.getByLabel('聊天输入', { exact: true })).toHaveValue('');
  await page.getByLabel('聊天输入', { exact: true }).fill('Independent B draft');
  await expect(page.locator('.chat-notice')).toContainText('后台继续');
  release();
  await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: 'AI paper', exact: true }).click();
  await expect(page.getByLabel('聊天输入', { exact: true })).toHaveValue('A draft remains');
  await expect(page.locator('.chat-message').last()).toContainText('Original document answer');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: 'Other B', exact: true }).click();
  await expect(page.getByLabel('聊天输入', { exact: true })).toHaveValue('Independent B draft');
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await page.locator('.history-thread').filter({ hasText: 'Question for A' }).click();
  await expect(page.locator('.document-tab.active')).toContainText('AI paper');
  await expect(page.locator('.chat-message').last()).toContainText('Original document answer');
});
test('follows the focused split without mixing document context or drafts', async ({ page }) => {
  const bodies: string[] = [];
  await page.route(`${endpoint}/**`, async (route) => {
    bodies.push(route.request().postData()!);
    await route.fulfill(answer('pane reply'));
  });
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('private paper A draft');
  await page.keyboard.press('ControlOrMeta+Alt+Shift+ArrowRight');
  await expect(page.locator('.reading-pane')).toHaveCount(2);
  await page.getByLabel('选择 PDF 文件', { exact: true }).setInputFiles({
    name: 'Second.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFixture(3),
  });
  await expect(page.locator('.document-tab.active')).toHaveText(/Second/);
  await expect(input).toHaveValue('');
  await input.fill('question about B');
  await input.press('Enter');
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('pane reply');
  expect(bodies[0]).toContain('Second.pdf');
  expect(bodies[0]).not.toMatch(/private paper A draft|AI paper\.pdf|Page 12\./);
  await page.keyboard.press('ControlOrMeta+Alt+ArrowLeft');
  await expect(input).toHaveValue('private paper A draft');
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Alt+ArrowRight');
  await expect(page.locator('.chat-message').first()).toContainText('question about B');
});

// Browser File permissions cannot survive reload. Native opaque handles are
// restored separately by the two-process desktop workspace test.
async function reopenBrowserPdf(page: Page) {
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles({ name: 'AI paper.pdf', mimeType: 'application/pdf', buffer: pdfFixture(12) });
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.mouse.move(500, 3);
}
// Opt in with local copies of arXiv:1706.03762 and arXiv:1810.04805.
// Only the API is mocked. Neither paper leaves the browser.
if (process.env.SMARTREADER_PAPERS) {
  test('switches between Attention and BERT during a formula question, then resumes after restart', async ({
    page,
  }, info) => {
    const root = process.env.SMARTREADER_PAPERS;
    const requests: string[] = [];
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => (finish = resolve));
    await page.route(`${endpoint}/**`, async (route) => {
      const body = route.request().postData() ?? '';
      requests.push(body);
      if (body.includes('attention.pdf')) {
        await waiting;
        await route.fulfill(
          answer('缩放点积注意力 [p.4]\n\n$$\\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$'),
        );
      } else await route.fulfill(answer('BERT 使用双向上下文 [p.1]'));
    });
    const picker = page.getByLabel('选择 PDF 文件', { exact: true });
    const input = page.getByLabel('聊天输入', { exact: true });
    await setup(page, 'openai', `${root}/attention.pdf`);
    const paper = page.locator('.pdf-page[data-page="4"]');
    await paper.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(paper.locator('canvas.ready')).toBeVisible();
    await page.keyboard.press('Control+Shift+X');
    await expect(page.locator('.region-capture')).toBeVisible();
    const box = (await paper.boundingBox())!;
    // Equation (1) in the PDF's 612 × 792 point coordinate space.
    await page.mouse.move(box.x + (box.width * 210) / 612, box.y + (box.height * 458) / 792);
    await page.mouse.down();
    await page.mouse.move(box.x + (box.width * 410) / 612, box.y + (box.height * 498) / 792, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.draft-attachments')).toContainText('第 4 页');
    await input.fill('为什么要进行缩放？');
    await input.press('Enter');
    await approve(page);
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toContain('data:image/png;base64,');
    expect(requests[0]).toContain('Scaled Dot-Product');
    await picker.setInputFiles(`${root}/bert.pdf`);
    await expect(page.locator('.document-tab.active')).toContainText('bert');
    await input.fill('什么是双向上下文？');
    await input.press('Enter');
    await expect(page.locator('.chat-message').last()).toContainText('BERT');
    expect(requests[1]).toContain('Bidirectional');
    expect(requests[1]).not.toContain('为什么要进行缩放');
    finish();
    await page.mouse.move(460, 3);
    await page.getByRole('button', { name: 'attention', exact: true }).click();
    await expect(page.locator('.katex')).toBeVisible();
    await page.locator('.page-citation').click();
    await expect(page.getByLabel('页码', { exact: true })).toHaveValue('4');
    await page.screenshot({ path: info.outputPath('attention.png') });
    await page.reload();
    await picker.setInputFiles(`${root}/attention.pdf`);
    await expect(paper.locator('canvas.ready')).toBeVisible();
    await page.keyboard.press('Control+j');
    await expect(page.locator('.katex')).toBeVisible();
    expect(requests).toHaveLength(2);
  });
}

async function setup(page: Page, protocol = 'openai', file?: string) {
  await page.goto('/');
  await page
    .getByLabel('选择 PDF 文件', { exact: true })
    .setInputFiles(file ?? { name: 'AI paper.pdf', mimeType: 'application/pdf', buffer: pdfFixture(12) });
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible();
  await page.getByLabel('服务商预设').selectOption({ label: '自定义 / NewAPI 网关' });
  await page.getByRole('button', { name: '添加服务', exact: true }).click();
  await page.getByLabel('服务名称', { exact: true }).fill('Test API');
  await page.getByLabel('API 协议', { exact: true }).selectOption(protocol);
  await page.getByLabel('API 根地址', { exact: true }).fill(endpoint);
  await page.getByLabel('API 密钥', { exact: true }).fill('test-not-a-real-secret');
  await page.getByLabel('模型 ID', { exact: true }).fill('fixture-model');
  await page.getByText('此模型支持图片输入', { exact: true }).click();
  await page.getByRole('button', { name: '保存服务', exact: true }).click();
  await expect(page.getByText('已保存。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /完成/ }).click();
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await expect(page.getByLabel('聊天输入', { exact: true })).toBeVisible();
}
async function approve(page: Page) {
  const dialog = page.getByRole('dialog', { name: '确认发送到 AI 服务' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '同意并继续' }).click();
}
async function startControlledReply(page: Page) {
  // Feed individual SSE chunks only after inspecting the previous paint.
  await page.addInitScript((endpoint) => {
    const request = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).startsWith(endpoint)) return request(input, init);
      const stream = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          window.addEventListener('test-delta', (event) => {
            const content = (event as CustomEvent<string | null>).detail;
            const data = content === null ? '[DONE]' : JSON.stringify({ choices: [{ delta: { content } }] });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
            if (content === null) controller.close();
          });
          document.body.dataset.streaming = 'true';
        },
      });
      return Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
    };
  }, endpoint);
  const send = (chunk: string | null) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-delta', { detail })), chunk);
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('推导过程');
  await input.press('Enter');
  await approve(page);
  await expect(page.locator('body')).toHaveAttribute('data-streaming', 'true');
  const reply = page.getByRole('article', { name: 'AI 回复' });
  const messages = page.locator('.chat-messages');
  return { send, reply, messages };
}

test('a small upward wheel pauses streaming until the reader returns to the bottom', async ({ page }) => {
  const { send, reply, messages } = await startControlledReply(page);
  const top = () => messages.evaluate((el) => el.scrollTop);
  const gap = () => messages.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await send('一段足够长的论证。\n\n'.repeat(70) + '起点');
  await expect(reply).toContainText('起点');
  await expect.poll(top).toBeGreaterThan(500);
  await expect.poll(gap).toBeLessThan(1);
  await messages.hover();
  await page.mouse.wheel(0, -20);
  await expect.poll(gap).toBeGreaterThan(0);
  expect(await gap()).toBeLessThan(48);
  const paused = await top();
  await send('，继续');
  await expect(reply).toContainText('，继续');
  expect(await top()).toBe(paused);
  await page.getByRole('button', { name: '关闭 AI 对话' }).click();
  await expect(messages).toHaveCount(0);
  await page.keyboard.press('Control+j');
  await expect.poll(top).toBe(paused);
  await messages.hover();
  await page.mouse.wheel(0, 10);
  await expect.poll(top).toBeGreaterThan(paused);
  expect(await gap()).toBeGreaterThan(0);
  expect(await gap()).toBeLessThan(48);
  const reading = await top();
  for (const chunk of ['，仍在生成', '\n\n下一段', '\n\n又一段']) {
    await send(chunk);
    await expect(reply).toContainText(chunk.trim());
    expect(await page.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
    expect(await top()).toBe(reading);
  }
  await page.mouse.wheel(0, 1000);
  await expect.poll(gap).toBeLessThan(1);
  const bottom = await top();
  await send('\n\n已恢复跟随');
  await expect(reply).toContainText('已恢复跟随');
  await expect.poll(top).toBeGreaterThan(bottom);
  await expect.poll(gap).toBeLessThan(1);
  await send(null);
  await expect(reply.locator('.stream-cursor')).toHaveCount(0);
  await expect.poll(gap).toBeLessThan(1);
});

test('streaming a long reply preserves selection, scroll and completed formula nodes', async ({ page }) => {
  const { send, reply, messages } = await startControlledReply(page);
  const paragraphs = Array.from({ length: 120 }, (_, i) => `段落 ${i}，完整的论证。`);
  paragraphs.splice(20, 0, '保留这段选区', `$$${'x+'.repeat(50)}y$$`);
  await send(paragraphs.join('\n\n') + '\n\n底部也可选中\n\n');
  const formulas = reply.locator('.formula.display');
  await expect(formulas).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  const bottom = await reply.getByText('底部也可选中', { exact: true }).evaluate(async (el) => {
    const list = el.closest('.chat-messages')!;
    list.scrollTop = list.scrollHeight;
    await new Promise(requestAnimationFrame);
    getSelection()!.selectAllChildren(el);
    return list.scrollTop;
  });
  await send('新的段落\n\n'.repeat(8) + '尾部公式 $$\\frac{1}');
  await expect(reply).toContainText('尾部公式 $$\\frac{1}');
  expect(await messages.evaluate((el) => el.scrollTop)).toBe(bottom);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('底部也可选中');
  const formula = await formulas.first().elementHandle();
  const scroll = await reply.getByText('保留这段选区', { exact: true }).evaluate(async (el) => {
    el.scrollIntoView({ block: 'center' });
    await new Promise(requestAnimationFrame);
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const math = document.querySelector<HTMLElement>('.formula.display')!;
    math.scrollLeft = 100;
    return el.closest('.chat-messages')!.scrollTop;
  });
  expect(scroll).toBeGreaterThan(0);
  for (const [chunk, marker] of [
    ['{2}$$\n\n接着讨论', '接着讨论'],
    ['更多内容\n\n' + '新的论据\n\n'.repeat(50) + '最后结论', '最后结论'],
    [null, '最后结论'],
  ] as const) {
    await send(chunk);
    if (chunk === null) await expect(reply.locator('.stream-cursor')).toHaveCount(0);
    await expect(reply).toContainText(marker);
    await expect(formulas.locator('.katex')).toHaveCount(2);
    expect(await formula!.evaluate((el) => el.isConnected && el.scrollLeft)).toBe(100);
    expect(await messages.evaluate((el) => el.scrollTop)).toBe(scroll);
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('保留这段选区');
  }
});
test('persists provider/history/draft/attachments, includes PDF context, quotes text and compacts without deleting originals', async ({
  page,
}) => {
  const requests: Record<string, unknown>[] = [];
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: 'data: {"choices":[{"delta":{"content":"已读文档 [p.3]。"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await setup(page);
  await page.getByLabel('聊天输入', { exact: true }).fill('这篇文档讲什么？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  expect(requests).toHaveLength(0);
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('已读文档');
  expect(JSON.stringify(requests[0])).toContain('Quiet reading. Page 1.');
  expect(JSON.stringify(requests[0])).toContain('[p.12]');
  expect(JSON.stringify(requests[0])).not.toContain('test-not-a-real-secret');
  await page
    .locator('.textLayer span')
    .filter({ hasText: 'Searchable text and selectable words.' })
    .first()
    .evaluate((span) => {
      const range = document.createRange();
      range.selectNodeContents(span);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
  await page.keyboard.press('Control+Shift+A');
  await expect(page.locator('.draft-attachments')).toContainText('文档引用');
  await page.locator('.chat-compose input[type=file]').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Local note\nAttachment evidence.'),
  });
  await expect(page.locator('.draft-attachments')).toContainText('notes.md');
  await page.getByLabel('聊天输入', { exact: true }).fill('解释这些引用');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.chat-message')).toHaveCount(4);
  await expect(page.locator('.chat-message').last()).toContainText('已读文档');
  expect(JSON.stringify(requests[1])).toContain('Attachment evidence.');
  await page.getByLabel('聊天输入', { exact: true }).fill('这是未发送草稿');
  await page.waitForTimeout(300);
  await page.reload();
  await reopenBrowserPdf(page);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await page.locator('.chat-history button').filter({ hasText: '这篇文档讲什么' }).click();
  await expect(page.locator('.chat-message')).toHaveCount(4);
  await expect(page.getByLabel('聊天输入', { exact: true })).toHaveValue('这是未发送草稿');
  await page.getByLabel('聊天输入', { exact: true }).fill('/compact');
  await page.getByLabel('聊天输入', { exact: true }).press('Enter');
  await expect(page.locator('.compact-summary')).toBeVisible();
  await expect(page.locator('.chat-message')).toHaveCount(4);
  expect(requests).toHaveLength(3);
});
test('supports region images, preference controls, model discovery and safe rendering of model HTML', async ({
  page,
}) => {
  const captured: Record<string, unknown>[] = [];
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { data: [{ id: 'discovered-model' }] } });
      return;
    }
    captured.push(route.request().postDataJSON());
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: '<img src=x onerror="window.pwned=true"> [p.2]' } }] })}\n\ndata: [DONE]\n\n`,
    });
  });
  await setup(page);
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByRole('button', { name: 'Test API', exact: true }).click();
  await page.getByRole('button', { name: '获取模型列表', exact: true }).click();
  await expect(page.locator('datalist option')).toHaveAttribute('value', 'discovered-model');
  await page.getByRole('button', { name: '阅读与偏好', exact: true }).click();
  await page.getByLabel('启动外观', { exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: /完成/ }).click();
  await page.keyboard.press('Control+Shift+X');
  await expect(page.locator('.region-capture')).toBeVisible();
  const box = await page.locator('.pdf-page').first().boundingBox();
  if (!box) throw Error('No page');
  await page.mouse.move(box.x + 35, box.y + 65);
  await page.mouse.down();
  await page.mouse.move(box.x + 205, box.y + 180, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.draft-attachments img')).toBeVisible();
  await page.getByLabel('聊天输入', { exact: true }).fill('看图');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('<img');
  expect(JSON.stringify(captured[0])).toContain('data:image/png;base64,');
  expect(await page.evaluate(() => Boolean((window as unknown as { pwned?: boolean }).pwned))).toBe(false);
});

for (const protocol of ['responses', 'anthropic', 'gemini'])
  test(`sends document context and receives ${protocol} streaming protocol`, async ({ page }) => {
    let body: Record<string, unknown> | undefined;
    await page.route(`${endpoint}/**`, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({
          status: 204,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        });
        return;
      }
      body = route.request().postDataJSON();
      const events =
        protocol === 'responses'
          ? [
              { type: 'response.output_text.delta', delta: '协议测试成功 [p.1]' },
              { type: 'response.completed' },
            ]
          : protocol === 'anthropic'
            ? [
                { type: 'content_block_delta', delta: { text: '协议测试成功 [p.1]' } },
                { type: 'message_stop' },
              ]
            : [
                {
                  candidates: [
                    { content: { parts: [{ text: '协议测试成功 [p.1]' }] }, finishReason: 'STOP' },
                  ],
                },
              ];
      await route.fulfill({
        contentType: 'text/event-stream',
        body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
      });
    });
    await setup(page, protocol);
    await page.getByLabel('聊天输入', { exact: true }).fill('协议测试');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await approve(page);
    await expect(page.locator('.chat-message').last()).toContainText('协议测试成功');
    expect(JSON.stringify(body)).toContain('Quiet reading. Page 1.');
    expect(JSON.stringify(body)).not.toContain('test-not-a-real-secret');
  });
test('stops a pending response, retries without losing originals and deletes a persisted conversation', async ({
  page,
}) => {
  let first = true;
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    if (first) {
      first = false;
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    await route
      .fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"重试成功"}}]}\n\ndata: [DONE]\n\n',
      })
      .catch(() => {});
  });
  await setup(page);
  await page.getByLabel('聊天输入', { exact: true }).fill('稍后停止');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await approve(page);
  await expect(page.locator('.chat-message')).toHaveCount(2);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(page.getByText('已停止 · 内容已保存', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.locator('.chat-message').last()).toContainText('重试成功');
  await expect(page.locator('.chat-message')).toHaveCount(3);
  await page.getByRole('button', { name: '会话操作', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await page
    .getByRole('dialog', { name: '删除会话', exact: true })
    .getByRole('button', { name: '删除会话', exact: true })
    .click();
  await expect(page.locator('.chat-message')).toHaveCount(0);
});
test('respects disabled document context through first-send consent and restores the startup appearance', async ({
  page,
}) => {
  let sent = '';
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      });
      return;
    }
    sent = JSON.stringify(route.request().postDataJSON());
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"未读取文档"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await setup(page);
  await page.getByRole('checkbox', { name: '附带文档正文', exact: true }).uncheck();
  await page.getByLabel('聊天输入', { exact: true }).fill('只聊这个问题');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('未读取文档');
  expect(sent).not.toContain('Quiet reading.');
  await expect(page.getByRole('checkbox', { name: '附带文档正文', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByRole('button', { name: '阅读与偏好', exact: true }).click();
  await page.getByLabel('启动外观', { exact: true }).selectOption('dark');
  await page.getByRole('button', { name: /完成/ }).click();
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('translates only the selection in a floating window without opening or modifying chat', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route(`${endpoint}/**`, async (route) => {
    requests.push(route.request().postData()!);
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"选中的译文"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('private unsent draft');
  await page.getByRole('button', { name: '关闭 AI 对话' }).click();
  await expect
    .poll(() =>
      page
        .locator('.pdf-page')
        .first()
        .evaluate(
          (el) =>
            el.querySelector('.textLayer span') &&
            Math.abs(el.clientWidth - innerWidth) < 2 &&
            Math.abs(
              (el.querySelector<HTMLCanvasElement>('canvas.ready')?.width ?? 0) / devicePixelRatio -
                el.clientWidth,
            ) < 2,
        ),
    )
    .toBe(true);
  await page
    .locator('.textLayer span')
    .filter({ hasText: 'Searchable text' })
    .first()
    .evaluate((span) => {
      const range = document.createRange();
      range.selectNodeContents(span);
      const s = getSelection()!;
      s.removeAllRanges();
      s.addRange(range);
      span.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
  await page.getByRole('button', { name: '翻译', exact: true }).click();
  const popover = page.getByRole('dialog', { name: '划词翻译' });
  await popover.getByText('同意并翻译').click();
  await expect(popover).toContainText('选中的译文');
  await popover.getByLabel('翻译目标语言').selectOption('日语');
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1]).toContain('日语');
  for (const body of requests) {
    expect(body).toContain('Searchable text');
    expect(body).not.toContain('Quiet reading.');
    expect(body).not.toContain('private unsent draft');
  }
  await expect(page.locator('.ai-panel')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await expect(input).toHaveValue('private unsent draft');
  await expect(page.locator('.chat-message')).toHaveCount(0);
});

test('forks an earlier answer and sends only the shared prefix to each branch', async ({ page }) => {
  const requests: string[] = [];
  await page.route(`${endpoint}/**`, async (route) => {
    requests.push(route.request().postData()!);
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: {"choices":[{"delta":{"content":"reply-${requests.length}"}}]}\n\ndata: [DONE]\n\n`,
    });
  });
  await setup(page);
  const send = async (text: string, turn: number) => {
    const input = page.getByLabel('聊天输入', { exact: true });
    await input.fill(text);
    await input.press('Enter');
    if (turn === 1) await approve(page);
    await expect(page.locator('.chat-message').last()).toContainText(`reply-${turn}`);
  };
  await send('shared question', 1);
  await send('only in original', 2);
  await page.getByRole('article', { name: 'AI 回复' }).first().getByTitle('从此处分支').click();
  await expect(page.locator('.branch-boundary')).toBeVisible();
  await send('only in child', 3);
  expect(requests[2]).toContain('reply-1');
  expect(requests[2]).not.toContain('only in original');
  expect(requests[2]).not.toContain('reply-2');
  await page.getByLabel('切换分支').selectOption({ index: 0 });
  await send('original continued', 4);
  expect(requests[3]).toContain('reply-2');
  expect(requests[3]).not.toContain('only in child');
  await page.getByLabel('切换分支').selectOption({ index: 1 });
  await expect(page.locator('.chat-message').last()).toContainText('reply-3');
});

test('manages searchable pinned/archived sessions, independent edit branches and portable history', async ({
  page,
}) => {
  await page.route(`${endpoint}/**`, async (route) => {
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"**Evidence** [p.2]"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('UniqueSessionEvidence');
  await input.press('Enter');
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('Evidence');
  await input.fill('/rename');
  await input.press('Enter');
  await page.getByLabel('会话名称', { exact: true }).fill('我的文献笔记');
  await page.getByRole('button', { name: '保存名称', exact: true }).click();
  await input.fill('/pin');
  await input.press('Enter');
  await expect(page.locator('.thread-title')).toHaveAttribute('title', '已置顶 · 我的文献笔记');
  await page.getByRole('button', { name: '编辑为新分支', exact: true }).first().click();
  await expect(input).toHaveValue('UniqueSessionEvidence');
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await input.fill('Modified branch');
  await input.press('Enter');
  await expect(page.locator('.chat-message')).toHaveCount(2);
  await page.getByRole('button', { name: '查看原会话', exact: true }).click();
  await expect(page.locator('.chat-message').first()).toContainText('UniqueSessionEvidence');
  await expect(page.locator('.chat-message').first()).not.toContainText('Modified branch');
  await page.getByRole('button', { name: '会话操作', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click();
  const path = await (await downloaded).path();
  if (!path) throw Error('Missing download');
  await input.fill('/archive');
  await input.press('Enter');
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await page.getByLabel('筛选会话历史', { exact: true }).selectOption('archived');
  await page.getByLabel('搜索会话历史', { exact: true }).fill('UniqueSessionEvidence');
  await page.locator('.history-thread').click();
  await expect(page.locator('.chat-notice')).toContainText('已归档');
  await page.getByRole('button', { name: '取消归档', exact: true }).click();
  await page.getByLabel('导入会话文件', { exact: true }).setInputFiles(path);
  await expect(page.locator('.chat-history')).toBeVisible();
  await page.getByLabel('搜索会话历史', { exact: true }).fill('我的文献笔记');
  await page.getByLabel('筛选会话历史', { exact: true }).selectOption('all');
  await expect(page.locator('.history-thread')).toHaveCount(2);
  await page.reload();
  await reopenBrowserPdf(page);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await page.getByLabel('搜索会话历史', { exact: true }).fill('UniqueSessionEvidence');
  await expect(page.locator('.history-thread')).toHaveCount(2);
});
test('uses real bounded read-only document tools before rendering a safe Markdown answer', async ({
  page,
}) => {
  const bodies: Record<string, unknown>[] = [];
  const replies = [
    '{"tool":"search_document","arguments":{"query":"Quiet reading"}}',
    '{"tool":"read_pages","arguments":{"pages":[2]}}',
    '# Result\n\n**Verified** [p.2]\n\n- evidence\n\n```js\nconst x = 1;\n```\n\n<img src="https://tracker.invalid/x" onerror="window.pwned=true">',
  ];
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204 });
      return;
    }
    bodies.push(route.request().postDataJSON());
    const text = replies[bodies.length - 1] ?? 'unexpected';
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
    });
  });
  await setup(page);
  await page.getByRole('button', { name: 'Agent 只读', exact: true }).click();
  await page.getByLabel('聊天输入', { exact: true }).fill('核实第二页证据');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('Verified');
  expect(bodies).toHaveLength(3);
  expect(JSON.stringify(bodies[1])).toContain('tool_result');
  expect(JSON.stringify(bodies[2])).toContain('Quiet reading. Page 2.');
  await expect(page.locator('.agent-tools details')).toHaveCount(2);
  const trace = page.locator('.agent-tools');
  await expect(trace).not.toHaveAttribute('open');
  await trace.locator(':scope > summary').click();
  await expect(trace.locator('details summary').first()).toContainText('Quiet reading');
  await trace.locator('details summary').last().click();
  await expect(trace.locator('details p').last()).toContainText('Quiet reading. Page 2.');
  await trace.getByRole('button', { name: '第 2 页' }).click();
  await expect(page.getByLabel('页码', { exact: true })).toHaveValue('2');
  await trace.locator(':scope > summary').click();
  await expect(trace).not.toHaveAttribute('open');
  await expect(page.locator('.safe-markdown strong')).toContainText('Verified');
  await expect(page.locator('.safe-markdown pre code')).toContainText('const x = 1;');
  await expect(page.locator('.safe-markdown img')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean((window as unknown as { pwned?: boolean }).pwned))).toBe(false);
  const main = await page.locator('main').boundingBox(),
    panel = await page.locator('.ai-panel').boundingBox();
  expect(main!.x + main!.width).toBeLessThanOrEqual(panel!.x + 1);
  await page.getByRole('button', { name: '[p.2]', exact: true }).click();
  await expect(page.getByLabel('页码', { exact: true })).toHaveValue('2');
  await page.screenshot({ path: test.info().outputPath('document-agent.png') });
});
test('refuses unauthorized Agent tools and caps repeated allowed requests', async ({ page }) => {
  let requests = 0,
    unauthorized = true;
  await page.route(`${endpoint}/**`, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204 });
      return;
    }
    requests++;
    const text = unauthorized
      ? '{"tool":"shell","arguments":{"command":"echo secret"}}'
      : '{"tool":"document_info","arguments":{}}';
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
    });
  });
  await setup(page);
  await page.getByRole('button', { name: 'Agent 只读', exact: true }).click();
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('不允许执行命令');
  await input.press('Enter');
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('未授权的工具');
  expect(requests).toBe(1);
  unauthorized = false;
  await input.fill('循环调用测试');
  await input.press('Enter');
  await expect(page.locator('.chat-message').last()).toContainText('4 次只读工具调用上限');
  expect(requests).toBe(6);
  await expect(page.locator('.chat-message').last().locator('.agent-tools details')).toHaveCount(4);
});
test('slash menu is keyboard accessible and corrupt history imports do not overwrite conversations', async ({
  page,
}) => {
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  await input.fill('/');
  await expect(page.getByRole('listbox', { name: '对话命令' })).toBeVisible();
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await input.fill('/agent');
  await input.press('Enter');
  await expect(page.locator('.agent-scope')).toBeVisible();
  await input.fill('/chat');
  await input.press('Enter');
  await expect(page.locator('.agent-scope')).toHaveCount(0);
  await page.getByLabel('导入会话文件', { exact: true }).setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"smartreader-conversations","version":99}'),
  });
  await expect(page.getByRole('alert')).toContainText('不支持的会话文件版本');
  await expect(input).toBeVisible();
});
test('does not store empty sessions, separates drafts and deletes history directly without resurrection', async ({
  page,
}) => {
  await page.route(`${endpoint}/**`, (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"Saved reply"}}]}\n\ndata: [DONE]\n\n',
    }),
  );
  await setup(page);
  const input = page.getByLabel('聊天输入', { exact: true });
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: '新建对话', exact: true }).click();
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await expect(page.locator('.history-row')).toHaveCount(0);
  await page.getByRole('button', { name: '关闭会话历史', exact: true }).click();
  await input.fill('Keep this unsent draft');
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: '新建对话', exact: true }).click();
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await expect(page.locator('.history-row')).toHaveCount(0);
  await page.getByLabel('筛选会话历史', { exact: true }).selectOption('drafts');
  await expect(page.locator('.history-thread')).toHaveCount(1);
  await page.locator('.history-thread').click();
  await expect(input).toHaveValue('Keep this unsent draft');
  await input.fill('Sent session for deletion');
  await input.press('Enter');
  await approve(page);
  await expect(page.locator('.chat-message').last()).toContainText('Saved reply');
  await input.fill('A pending autosave');
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await page.getByLabel('筛选会话历史', { exact: true }).selectOption('all');
  await page.getByRole('button', { name: '删除会话 Sent session for deletion', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '删除会话', exact: true });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.history-thread')).toHaveCount(1);
  await page.getByRole('button', { name: '删除会话 Sent session for deletion', exact: true }).click();
  await confirm.getByRole('button', { name: '删除会话', exact: true }).click();
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await page.waitForTimeout(350);
  await page.reload();
  await reopenBrowserPdf(page);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await expect(page.locator('.history-row')).toHaveCount(0);
});
test('resizes real sidebars without overlay at wide and narrow widths and dismisses popovers outside', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page);
  await page.getByLabel('聊天输入', { exact: true }).blur();
  await page.keyboard.press('ControlOrMeta+Shift+d');
  await expect(page.locator('.sidebar')).toBeVisible();
  const nonoverlap = async () => {
    const left = await page.locator('.sidebar').boundingBox(),
      reader = await page.locator('.reader-scroll').boundingBox(),
      right = await page.locator('.ai-panel').boundingBox();
    expect(reader!.x).toBeGreaterThanOrEqual(left!.x + left!.width - 1);
    expect(reader!.x + reader!.width).toBeLessThanOrEqual(right!.x + 1);
    expect(reader!.width).toBeGreaterThan(100);
  };
  await nonoverlap();
  const divider = page.getByRole('separator', { name: '调整对话侧栏宽度' });
  const old = Number(await divider.getAttribute('aria-valuenow'));
  await divider.focus();
  await divider.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', String(old + 12));
  const nav = page.getByRole('separator', { name: '调整导航侧栏宽度' });
  const box = await nav.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 100);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 35, box!.y + 100, { steps: 6 });
  await page.mouse.up();
  await expect(nav).toHaveAttribute('aria-valuenow', '271');
  await nonoverlap();
  await page.setViewportSize({ width: 680, height: 760 });
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await expect(page.locator('.ai-panel')).toBeVisible();
  const narrowReader = await page.locator('.reader-scroll').boundingBox(),
    narrowChat = await page.locator('.ai-panel').boundingBox();
  expect(narrowReader!.width).toBeGreaterThan(300);
  expect(narrowReader!.x + narrowReader!.width).toBeLessThanOrEqual(narrowChat!.x + 1);
  const outside = () => page.locator('.reader-scroll').click({ position: { x: 10, y: 80 } });
  await page.getByRole('button', { name: '会话操作', exact: true }).click();
  await expect(page.locator('.session-menu')).toBeVisible();
  await outside();
  await expect(page.locator('.session-menu')).toHaveCount(0);
  await page.getByRole('button', { name: '会话历史', exact: true }).click();
  await outside();
  await expect(page.locator('.chat-history')).toHaveCount(0);
  await page.getByLabel('聊天输入', { exact: true }).fill('/');
  await expect(page.locator('.slash-menu')).toBeVisible();
  await outside();
  await expect(page.locator('.slash-menu')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('resizable-sidebars-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: test.info().outputPath('resizable-sidebars-mac.png') });
  await page.reload();
  await reopenBrowserPdf(page);
  await page.getByRole('button', { name: '打开 AI 对话', exact: true }).click();
  await expect(page.getByRole('separator', { name: '调整对话侧栏宽度' })).toHaveAttribute(
    'aria-valuenow',
    String(old + 12),
  );
});
test('dismisses settings on the backdrop but protects unsaved provider changes', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.mouse.click(3, 3);
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '配置模型', exact: true }).click();
  await page.getByRole('button', { name: 'Test API', exact: true }).click();
  await page.getByLabel('服务名称', { exact: true }).fill('Unsaved provider');
  await page.mouse.click(3, 3);
  await expect(page.getByText('服务配置尚未保存', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await expect(page.getByLabel('服务名称', { exact: true })).toHaveValue('Unsaved provider');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '放弃并关闭', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toHaveCount(0);
});
