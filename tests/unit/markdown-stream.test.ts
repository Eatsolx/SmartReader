import MarkdownIt from 'markdown-it';
import { expect, test, vi } from 'vitest';
import { MarkdownStream, renderMarkdown } from '../../src/lib/markdown/render';

test('a long completed prefix is absent from subsequent parser and renderer calls', () => {
  const stream = new MarkdownStream();
  const prefix =
    Array.from({ length: 250 }, (_, i) => `段落 ${i} · $x^2$ [p.1]\n\n`).join('') +
    '# 附录\n```ts\nconst x = 1;\n```\n';
  const initial = stream.render(prefix);
  expect(initial).toHaveLength(252);
  const parse = vi.spyOn(MarkdownIt.prototype, 'parse');
  const render = vi.spyOn(Object.getPrototypeOf(new MarkdownIt().renderer), 'render');
  try {
    for (const tail of ['后', '后续', '后续 $y', '后续 $y$']) {
      const blocks = stream.render(prefix + tail);
      expect(blocks.slice(0, -1)).toEqual(initial);
    }
    expect(parse.mock.calls.map(([text]) => text)).toEqual(['后', '后续', '后续 $y', '后续 $y$']);
    expect(render).toHaveBeenCalledTimes(4);
  } finally {
    parse.mockRestore();
    render.mockRestore();
  }
});

test.each([
  '正文\n#tag\n---\n另起一段\n\n$x$ 和 $$y$$\n\n结束',
  '开头\r\n\r\n```ts\r\nconst a = 1;\r\n\r\n# title\r\n```\r\n\r\n正文',
  '```\n代码\n    ```\n---\n```\n结束',
  '1. abc\n\n2. def\n   - nested\n\n   continued\n\n结束',
  '一段\n\n    abc\n\n    def\n\n结束',
  '引用\n> 一\n> 二\n\n> 三\n\n结束',
  '标题\n| a | b |\n| --- | --- |\n| x | y |\n\n结束',
  '参见 [原文][a]。\n\n正文\n\n[a]: https://example.org\n  "来源"\n\n[更多][a]',
  '[a]: https://example.org\n\n[原文][a]\n\n继续\n\n[更多][a]',
])('streamed HTML matches a fresh render at every character: %s', (source) => {
  const stream = new MarkdownStream();
  for (let i = 1; i <= source.length; i++) {
    const text = source.slice(0, i);
    expect(stream.render(text).join(''), JSON.stringify(text)).toBe(renderMarkdown(text));
  }
  expect(stream.render('替换\n\n内容').join('')).toBe(renderMarkdown('替换\n\n内容'));
  expect(stream.render('')).toEqual([]);
});
