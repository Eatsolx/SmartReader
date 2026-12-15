import { describe, expect, it } from 'vitest';
import {
  branchFamily,
  conversationPackage,
  forkConversation,
  importConversations,
  matchesConversation,
} from '../../src/lib/ai/conversations';
import { newConversation } from '../../src/lib/ai/types';
import { parseToolCall, runDocumentTool } from '../../src/lib/ai/agent';
import { renderMarkdown, safeLink } from '../../src/lib/markdown/render';

function fixture() {
  const c = newConversation('fingerprint', '论文.pdf', 'private-provider');
  c.title = '证据';
  c.messages = [
    {
      id: 'm1',
      role: 'user',
      text: 'question',
      attachments: [{ id: 'a', type: 'text', name: 'note', text: 'UniqueEvidence' }],
      created: 1,
    },
    { id: 'm2', role: 'assistant', text: 'answer [p.1]', attachments: [], created: 2, status: 'done' },
  ];
  return c;
}
describe('portable conversations', () => {
  it('roundtrips content with fresh identities, not providers, and accepts old exports', () => {
    const c = fixture();
    c.pinned = true;
    c.mode = 'agent';
    for (const source of [conversationPackage([c]), JSON.stringify(c)]) {
      const [copy] = importConversations(source);
      expect(copy.id).not.toBe(c.id);
      expect(copy.providerId).toBe('');
      expect(copy.pinned).toBe(true);
      expect(copy.mode).toBe('agent');
      expect(copy.messages[0].id).not.toBe('m1');
      expect(copy.messages[0].attachments[0].text).toBe('UniqueEvidence');
    }
  });
  it('validates the whole import before returning records and rejects future formats', () => {
    expect(() =>
      importConversations(
        JSON.stringify({ format: 'smartreader-conversations', version: 2, conversations: [] }),
      ),
    ).toThrow();
    expect(() =>
      importConversations(
        JSON.stringify({
          format: 'smartreader-conversations',
          version: 1,
          conversations: [fixture(), { title: 'bad' }],
        }),
      ),
    ).toThrow();
  });
  it('recovers queued work as paused drafts without binding a backup to a live OpenCode session', () => {
    const c = fixture();
    c.remote = 'ses_private';
    c.messages[0].remoteId = 'msg_private';
    c.context = false;
    c.messages[0].attachments[0].anchor = { from: 0, to: 14, version: 'revision' };
    c.queued = [c.messages[0]];
    const exported = conversationPackage([c]);
    expect(exported).not.toContain('private');
    const [copy] = importConversations(exported);
    expect(copy.context).toBe(false);
    expect(copy.queued?.[0].attachments[0].anchor).toEqual({ from: 0, to: 14, version: 'revision' });
    expect(copy.queued?.[0].id).not.toEqual(copy.messages[0].id);
  });
  it('rejects remote/executable image attachments and illegal compact boundaries', () => {
    for (const data of [
      'https://tracker.invalid/a.png',
      'data:image/svg+xml;base64,AAAA',
      'javascript:alert(1)',
    ]) {
      const c = fixture();
      c.messages[0].attachments = [{ id: 'x', type: 'image', name: 'x', data }];
      expect(() => importConversations(JSON.stringify(c))).toThrow();
    }
    const c = fixture();
    c.compactedThrough = 10;
    expect(() => importConversations(JSON.stringify(c))).toThrow();
  });
  it('normalizes interrupted generations and does not execute imported tools', () => {
    const c = fixture();
    c.messages[1].status = 'streaming';
    c.messages[1].tools = [
      { id: 't', tool: 'read_pages', input: '{"pages":[1]}', result: 'saved', status: 'running' },
    ];
    const [out] = importConversations(JSON.stringify(c));
    expect(out.messages[1].status).toBe('stopped');
    expect(out.messages[1].tools?.[0].status).toBe('error');
    c.messages[0].created = 1e300;
    expect(
      Number.isFinite(new Date(importConversations(JSON.stringify(c))[0].messages[0].created).getTime()),
    ).toBe(true);
  });
  it('forks exact originals, excludes future compact facts and never mutates source', () => {
    const c = fixture();
    c.summary = 'future fact';
    c.compactedThrough = 2;
    const fork = forkConversation(c, 0);
    fork.messages[0].attachments[0].text = 'changed';
    expect(c.messages[0].attachments[0].text).toBe('UniqueEvidence');
    expect(fork.messages).toHaveLength(1);
    expect(fork.summary).toBe('');
    expect(fork.compactedThrough).toBe(0);
    expect(fork.parentId).toBe(c.id);
  });
  it('searches archived content and attachments without requiring a model', () => {
    expect(matchesConversation(fixture(), 'uniqueevidence')).toBe(true);
    expect(matchesConversation(fixture(), 'unrelated')).toBe(false);
  });
  it('branches from a replaced answer and relinks only backed-up relatives', () => {
    const c = fixture();
    c.messages[1].superseded = true;
    c.messages.push({ ...c.messages[1], id: 'm3', text: 'later retry', superseded: false });
    const child = forkConversation(c, 1);
    expect(child.messages.at(-1)?.superseded).toBeFalsy();
    expect(c.messages[1].superseded).toBe(true);
    const grandchild = forkConversation(child, 0, 2);
    const items = importConversations(conversationPackage([child, c, grandchild]));
    expect(branchFamily(items, items[2]).map(({ session, depth }) => [session.id, depth])).toEqual([
      [items[1].id, 0],
      [items[0].id, 1],
      [items[2].id, 2],
    ]);
    expect(items[0].inheritedCount).toBe(2);
    expect(importConversations(conversationPackage([child]))[0].parentId).toBeUndefined();
  });
});
describe('bounded current-document Agent', () => {
  const pages = ['Alpha evidence', '第二页：Unicode 证据', 'Alpha again'];
  it('parses only one complete, allowlisted structured request', () => {
    expect(parseToolCall('normal answer [p.1]')).toBeNull();
    expect(parseToolCall('```json\n{"tool":"document_info","arguments":{}}\n```')?.tool).toBe(
      'document_info',
    );
    expect(() => parseToolCall('{"tool":"shell","arguments":{"command":"rm"}}')).toThrow();
    expect(() => parseToolCall('{"tool":"read_pages"')).toThrow();
    expect(() => parseToolCall('{"tool":"document_info","arguments":{},"path":"/secret"}')).toThrow();
  });
  it('reads and searches only valid page indices, with strict argument schemas', () => {
    expect(runDocumentTool({ tool: 'read_pages', arguments: { pages: [2] } }, pages, 'paper')).toContain(
      '[p.2]\n第二页',
    );
    expect(
      runDocumentTool({ tool: 'search_document', arguments: { query: 'unicode' } }, pages, 'paper'),
    ).toContain('[p.2]');
    for (const args of [
      { pages: [0] },
      { pages: [4] },
      { pages: [1, 2, 3, 1] },
      { pages: [1], path: '/secret' },
    ])
      expect(() => runDocumentTool({ tool: 'read_pages', arguments: args }, pages, 'paper')).toThrow();
  });
  it('bounds read outputs and distinguishes scans from negative evidence', () => {
    expect(
      runDocumentTool({ tool: 'read_pages', arguments: { pages: [1] } }, ['a'.repeat(30000)], 'p').length,
    ).toBeLessThanOrEqual(12000);
    expect(
      runDocumentTool({ tool: 'search_document', arguments: { query: 'missing' } }, [''], 'p'),
    ).toContain('扫描图像');
  });
});
describe('safe Markdown AST', () => {
  it('renders useful structure without treating HTML or remote images as elements', () => {
    const html = renderMarkdown(
      '# Title\n\n- one\n- two\n\n```js\n<img onerror=x>\n```\n\n| A | B |\n| --- | --- |\n| x | y |\n\n<img src=x> ![a](https://example.com/img)',
    );
    for (const tag of ['h1', 'ul', 'code', 'table']) expect(html).toContain(`<${tag}`);
    expect(html).not.toContain('<img');
  });
  it('allows page citations and explicit safe links, rejects executable schemes', () => {
    expect(renderMarkdown('**Source [p.2]**')).toContain('data-page="2"');
    expect(renderMarkdown('[bad](javascript:alert)')).not.toContain('<a');
    expect(safeLink('data:text/html,x')).toBeUndefined();
    expect(safeLink('https://example.com')).toBe('https://example.com/');
  });
  it('keeps code, prices and unfinished equations literal, including in streaming text', () => {
    expect(renderMarkdown('`$x$` $5 and $10. \\$7\n\n$$\\frac{x}')).not.toContain('class="katex"');
    const html = renderMarkdown(String.raw`$x^2$ and \(y\) and \[\begin{matrix}1&2\\3&4\end{matrix}\]`);
    expect(html.match(/data-tex=/g)).toHaveLength(3);
    expect(html).not.toContain('formula-error');
  });
});
