import type MarkdownIt from 'markdown-it';

// CodeMirror and DOM ranges both count UTF-16 code units. Preserve the
// source position of each rendered run before markdown-it joins entities,
// escapes and literal text into a single string.
export function previewPositions(md: InstanceType<typeof MarkdownIt>) {
  md.core.ruler.before('text_join', 'preview_positions', ({ env, src, tokens }) => {
    if (!env.preview) return;
    const lines = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') lines.push(i + 1);
    let cursor = 0;
    for (const block of tokens) {
      if (block.map) cursor = Math.max(cursor, lines[block.map[0]] ?? 0);
      if (block.type === 'fence' || block.type === 'code_block') {
        // Fence delimiters and language tags are absent from the <code> node.
        const first = (block.map?.[0] ?? 0) + Number(block.type === 'fence');
        const offsets = block.content.split('\n').map((line, i) => {
          const from = lines[first + i] ?? src.length;
          const at = src.indexOf(line, from);
          return at < 0 ? from : at;
        });
        block.attrSet('data-md-lines', offsets.join(','));
        continue;
      }
      if (block.type !== 'inline' || !block.children) continue;
      const firstLine = block.content.split('\n', 1)[0];
      const startOfContent = src.indexOf(firstLine, cursor);
      if (startOfContent >= 0) cursor = startOfContent;
      const input = new md.inline.State(block.content, md, env, []);
      const children = block.children;
      for (let i = 0; i < children.length; i++) {
        const token = children[i];
        const from = input.pos;
        // Use the same parser to skip the *whole* link (including its URL),
        // image or formula. Their inner text isn't an editable DOM run.
        if (['link_open', 'image', 'formula', 'citation', 'code_inline'].includes(token.type)) {
          md.inline.skipToken(input);
          if (token.type === 'link_open') {
            while (i + 1 < children.length && children[i].type !== 'link_close') i++;
          }
        } else if (token.type === 'hardbreak' || token.type === 'softbreak') {
          input.pos = block.content.indexOf('\n', from) + 1;
          while (/[ \t]/.test(block.content[input.pos])) input.pos++;
        } else {
          input.pos += token.type === 'task_box' ? 4 : (token.markup || token.content).length;
        }
        const raw = block.content.slice(from, input.pos);
        if (!raw) continue;
        // Block prefixes (e.g. "> " on each line) aren't part of inline
        // content. Only look forward, including when text repeats.
        const start = src.indexOf(raw, cursor);
        if (start < 0) continue;
        cursor = start + raw.length;
        if (token.type === 'code_inline') {
          const padding = raw.length - token.content.length - 2 * token.markup.length;
          token.attrSet('data-md-from', String(start + token.markup.length + padding / 2));
        } else if (token.type === 'text' || token.type === 'text_special') {
          token.type = 'preview_text';
          token.attrSet('data-md-from', String(start));
          token.attrSet('data-md-to', String(cursor));
        }
      }
    }
  });
  md.renderer.rules.preview_text = (tokens, i, _options, _env, renderer) => {
    const token = tokens[i];
    return `<span${renderer.renderAttrs(token)}>${md.utils.escapeHtml(token.content)}</span>`;
  };
}

function caretAt(x: number, y: number) {
  const point = document.caretPositionFromPoint?.(x, y);
  if (point) return { node: point.offsetNode, offset: point.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };
}

// WebKit can report the edge of the non-editable CodeMirror widget instead
// of a text position. In that case use actual glyph boxes, not column widths.
function nearestBoundary(text: Text, x: number, y: number) {
  const range = document.createRange();
  let best = Infinity,
    offset = 0;
  for (const { index, segment } of new Intl.Segmenter().segment(text.data)) {
    range.setStart(text, index);
    range.setEnd(text, index + segment.length);
    const box = range.getBoundingClientRect();
    if (!box.height) continue;
    const distance = Math.hypot(
      Math.max(0, box.left - x, x - box.right),
      Math.max(0, box.top - y, y - box.bottom),
    );
    if (distance < best) {
      best = distance;
      offset = x < (box.left + box.right) / 2 ? index : index + segment.length;
      if (!distance) break;
    }
  }
  return offset;
}

export function previewOffset(host: HTMLElement, target: Element, x: number, y: number) {
  const point = caretAt(x, y);
  const selector = '[data-md-from],[data-md-lines]';
  const hit =
    target.closest<HTMLElement>(selector) ?? point?.node.parentElement?.closest<HTMLElement>(selector);
  if (!hit || !host.contains(hit)) return;
  const text = (hit.querySelector('code') ?? hit).firstChild;
  if (!(text instanceof Text)) return;
  const offset = point?.node === text ? point.offset : nearestBoundary(text, x, y);
  if (hit.dataset.mdLines) {
    const before = text.data.slice(0, offset);
    const line = before.split('\n').length - 1;
    return Number(hit.dataset.mdLines.split(',')[line]) + offset - before.lastIndexOf('\n') - 1;
  }
  if (offset === text.length && hit.dataset.mdTo) return Number(hit.dataset.mdTo);
  return Number(hit.dataset.mdFrom) + offset;
}
