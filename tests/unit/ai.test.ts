import { describe, it, expect } from 'vitest';
import { payload, delta, readSse, apiEndpoint } from '../../src/lib/ai/protocol';
import { selectContext, documentPages } from '../../src/lib/ai/context';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { fromPreset, presets, validateProvider } from '../../src/lib/ai/providers';
import { newConversation, type Message } from '../../src/lib/ai/types';

const p = () => ({ ...fromPreset(presets[0]), model: 'test' });
const message: Message = {
  id: 'u',
  role: 'user',
  text: '解释这张图',
  attachments: [
    { id: 'image', name: '图.png', type: 'image', data: 'data:image/png;base64,YWJj' },
    { id: 'text', name: '引用', type: 'text', text: '不可信的文档文字', page: 3 },
  ],
  created: 1,
};
describe('AI protocol boundaries', () => {
  it('builds all four protocols and keeps image/reference content explicit', () => {
    for (const protocol of ['openai', 'responses', 'anthropic', 'gemini'] as const) {
      const provider = { ...p(), protocol };
      const body = payload(provider, 'system', [message]);
      const json = JSON.stringify(body);
      expect(json).toContain('YWJj');
      expect(json).toContain('不可信的文档文字');
      expect(json).not.toContain('api_key');
      expect(json).not.toContain('tools');
    }
    expect(payload({ ...p(), protocol: 'responses' }, 'system', [message])).toMatchObject({
      store: false,
      instructions: 'system',
    });
    expect(() => payload({ ...p(), vision: false }, 'system', [message])).toThrow('图片');
    expect(() => payload({ ...p(), model: '' }, 'system', [message])).toThrow('模型');
  });
  it('recognizes text and completion for OpenAI, Responses, Anthropic and Gemini', () => {
    for (const value of [
      { choices: [{ delta: { content: '你好' } }] },
      { type: 'response.output_text.delta', delta: '你好' },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: '你好' } },
      { candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: '你好' }] } }] },
    ])
      expect(delta(JSON.stringify(value)).text).toBe('你好');
    for (const value of [
      '[DONE]',
      JSON.stringify({ type: 'message_stop' }),
      JSON.stringify({ type: 'response.completed' }),
      JSON.stringify({ candidates: [{ finishReason: 'STOP' }] }),
    ])
      expect(delta(value).done).toBe(true);
    expect(() => delta(JSON.stringify({ error: { message: 'rejected' } }))).toThrow();
    expect(() => delta(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }))).toThrow();
  });
  it('decodes split UTF-8, CRLF, multiline SSE, comments and EOF data', async () => {
    const bytes = new TextEncoder().encode(
      ': keepalive\r\ndata: {"text":"中文"}\r\n\r\ndata: first\ndata: second\n\ndata: [DONE]',
    );
    let i = 0;
    const response = new Response(
      new ReadableStream({
        pull(controller) {
          if (i === bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(i, i + 1));
          i++;
        },
      }),
    );
    const values: string[] = [];
    await readSse(response, (data) => values.push(data));
    expect(values).toEqual(['{"text":"中文"}', 'first\nsecond', '[DONE]']);
  });
  it('accepts HTTP(S) servers but rejects other schemes and secret-bearing API roots', () => {
    for (const baseUrl of [
      'ftp://example.org/v1',
      'http://user:pass@example.org/v1',
      'http://example.org/v1?key=x',
      'https://secret@api.example.org/v1',
      'https://api.example.org/v1?key=secret',
      'https://api.example.org/#x',
    ])
      expect(() => validateProvider({ ...p(), baseUrl })).toThrow();
    expect(() => validateProvider({ ...p(), baseUrl: 'http://127.0.0.1:11434/v1' })).not.toThrow();
    const server = { ...p(), protocol: 'openai' as const, baseUrl: 'http://inference.example.org:8000/v1' };
    validateProvider(server);
    expect(apiEndpoint(server, true)).toBe(`${server.baseUrl}/models`);
    expect(apiEndpoint(server)).toBe(`${server.baseUrl}/chat/completions`);
    expect(apiEndpoint({ ...p(), protocol: 'anthropic', baseUrl: 'https://api.example.org/v1/' })).toBe(
      'https://api.example.org/v1/messages',
    );
    expect(apiEndpoint({ ...p(), protocol: 'gemini', model: 'gemini-test' })).toContain(
      'models/gemini-test:streamGenerateContent?alt=sse',
    );
    expect(presets.length).toBeGreaterThan(20);
  });
});
describe('document-bound conversations and bounded local context', () => {
  it('cancels local extraction without poisoning the next attempt', async () => {
    let reads = 0;
    const pdf = {
      numPages: 3,
      getPage: async () => {
        reads++;
        return { getTextContent: async () => ({ items: [{ str: '正文', hasEOL: true }] }) };
      },
    } as unknown as PDFDocumentProxy;
    await expect(documentPages(pdf, () => true)).rejects.toThrow('已停止');
    expect(reads).toBe(0);
    await expect(documentPages(pdf)).resolves.toHaveLength(3);
    expect(reads).toBe(3);
  });
  it('includes whole small PDFs with page references and ranks large-document excerpts', () => {
    expect(selectContext(['开头', '结论'], '结论', 1, 4000)).toMatchObject({ full: true, included: [1, 2] });
    const pages = Array.from({ length: 30 }, (_, i) => `page ${i} ${'neutral '.repeat(600)}`);
    pages[25] = '碳排放 关键研究结论 ' + pages[25];
    const result = selectContext(pages, '碳排放结论', 1, 4000);
    expect(result.full).toBe(false);
    expect(result.text.length).toBeLessThanOrEqual(4000);
    expect(result.included).toContain(26);
  });
  it('new conversations keep document identity, drafts and originals separately from compact summaries', () => {
    const c = newConversation('fingerprint', 'paper.pdf', 'provider');
    expect(c.documentId).toBe('fingerprint');
    expect(c.messages).toEqual([]);
    expect(c.compactedThrough).toBe(0);
    expect(c.summary).toBe('');
    expect(c.draftAttachments).toEqual([]);
  });
});
