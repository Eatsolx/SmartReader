import MarkdownIt, { type Env, type Token } from 'markdown-it';
import katex from 'katex';
import { previewPositions } from './preview';

const md = new MarkdownIt({ html: false, linkify: false });
const escape = md.utils.escapeHtml;
const cache = new Map<string, string>();
export function safeLink(raw: string) {
  if (/[\s\x00-\x1f\x7f]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (['http:', 'https:', 'mailto:'].includes(url.protocol)) return url.href;
  } catch {
    /* plain text */
  }
}
md.validateLink = (url) => !!safeLink(url) || /^data:image\/(png|jpeg|webp|gif);base64,[\w+/=]+$/.test(url);
md.renderer.rules.image = (tokens, i) => {
  const src = String(tokens[i].attrGet('src') ?? ''),
    alt = escape(tokens[i].content);
  return src.startsWith('data:image/')
    ? `<img src="${escape(src)}" alt="${alt}">`
    : `<span class="image-caption">${alt || '图片'}</span>`;
};
md.renderer.rules.link_open = (tokens, i) => {
  const url = safeLink(String(tokens[i].attrGet('href') ?? ''));
  return url ? `<a href="${escape(url)}" rel="noopener noreferrer">` : '<a>';
};
md.renderer.rules.table_open = () => '<div class="message-table"><table>';
md.renderer.rules.table_close = () => '</table></div>';
md.inline.ruler.before('link', 'citation', (state, silent) => {
  if (state.src[state.pos] !== '[' || state.linkLevel) return false;
  const match = state.src.slice(state.pos).match(/^\[(?:([^\]\n]{1,180}):)?p\.\s*(\d{1,6})\](?!\()/);
  if (!match) return false;
  if (!silent) {
    const token = state.push('citation', 'button', 0);
    token.content = match[0];
    token.meta = { name: match[1] ?? '', page: match[2] };
  }
  state.pos += match[0].length;
  return true;
});
md.renderer.rules.citation = (tokens, i) => {
  const { name, page } = tokens[i].meta!;
  return `<button class="page-citation" data-page="${page}" data-source="${escape(String(name))}">${escape(tokens[i].content)}</button>`;
};
md.core.ruler.after('inline', 'tasks', (state) => {
  for (let i = 2; i < state.tokens.length; i++) {
    const t = state.tokens[i];
    if (t.type !== 'inline' || state.tokens[i - 2].type !== 'list_item_open') continue;
    const first = t.children?.[0];
    if (first?.type !== 'text' || !/^\[[ xX]\] /.test(first.content)) continue;
    const box = new state.Token('task_box', 'input', 0);
    box.content = first.content[1] === ' ' ? '' : 'checked';
    first.content = first.content.slice(4);
    t.children!.unshift(box);
  }
});
md.renderer.rules.task_box = (tokens, i) => `<input type="checkbox" disabled ${tokens[i].content}> `;

function formula(source: string, display: boolean) {
  const key = `${display}:${source}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (source.length > 16000) return escape(source);
  try {
    const html = katex.renderToString(source, {
      displayMode: display,
      throwOnError: true,
      trust: false,
      maxExpand: 500,
      maxSize: 20,
      strict: 'ignore',
    });
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(key, html);
    return html;
  } catch {
    return `<code class="formula-error">${escape(source)}</code>`;
  }
}
const delimiters = [
  ['$$', '$$'],
  ['\\[', '\\]'],
  ['\\(', '\\)'],
  ['$', '$'],
];
md.inline.ruler.before('escape', 'formula', (state, silent) => {
  const { src, pos } = state;
  if (src[pos] !== '$' && src[pos] !== '\\') return false;
  const pair = delimiters.find(([op]) => src.startsWith(op, pos));
  if (!pair) return false;
  const [op, close] = pair,
    from = pos + op.length;
  if (op === '$' && /\s/.test(src[from])) return false;
  let end = from;
  while (end < state.posMax) {
    if (src.startsWith(close, end)) break;
    if (op === '$' && src[end] === '\n') return false;
    end += src[end] === '\\' ? 2 : 1;
  }
  const raw = src.slice(from, end);
  if (op === '$' && (!raw || /\s$/.test(raw) || /\d/.test(src[end + 1]))) return false;
  if (end >= state.posMax) {
    if (op === '$') return false;
    if (!silent) state.pending += src.slice(pos, state.posMax);
    state.pos = state.posMax;
    return true;
  }
  if (!silent) {
    const token = state.push('formula', 'span', 0);
    token.content = raw.trim();
    token.block = op === '$$' || op === '\\[';
  }
  state.pos = end + close.length;
  return true;
});
md.renderer.rules.formula = (tokens, i) => {
  const { content, block } = tokens[i];
  return `<button class="formula${block ? ' display' : ''}" data-tex="${escape(content)}" title="放大并复制 LaTeX">${formula(content, block)}</button>`;
};
md.use(previewPositions);
export function renderPreview(source: string) {
  return md.render(source, { preview: true });
}
export function renderMarkdown(source: string) {
  return md.render(source);
}

export function blockRanges(source: string) {
  return md.parse(source, {}).flatMap((t) => (t.map && t.level === 0 && t.nesting !== -1 ? [t.map] : []));
}

// Some blocks are final even before we see the following block. A blank
// line alone cannot close a loose list, an indented code block or a fence.
function closedEnd(token: Token, tail: string, lines: number[]) {
  if (!token.map) return;
  const [start, end] = token.map;
  if (end >= lines.length) return;
  switch (token.type) {
    case 'hr':
    case 'heading_open':
      return lines[end];
    case 'fence': {
      // The map includes both delimiters, content excludes them. Let the
      // parser decide whether an indented run of backticks really closed it.
      const bodyLines = token.content.match(/\n/g)?.length ?? 0;
      if (end - start === bodyLines + 2) return lines[end];
      break;
    }
    case 'paragraph_open':
    case 'blockquote_open':
    case 'table_open':
      if (end + 1 < lines.length && /^[ \t]*[\r\n]+$/.test(tail.slice(lines[end], lines[end + 1])))
        return lines[end + 1];
  }
}

// One cursor per reply. Only the unsealed suffix goes through markdown-it.
export class MarkdownStream {
  private previous = '';
  private offset = 0;
  private complete: string[] = [];
  private references: Env['references'];

  render(source: string): string[] {
    if (!source.startsWith(this.previous)) this.reset();
    this.previous = source;

    const tail = source.slice(this.offset);
    const env: Env = { references: this.references && { ...this.references } };
    const tokens = md.parse(tail, env);
    const definitions = Object.keys(env.references ?? {}).length > Object.keys(this.references ?? {}).length;
    if (definitions && this.offset) {
      // A newly arrived link definition can resolve earlier [text][id]s.
      this.reset();
      return this.render(source);
    }

    const lines = [0];
    for (const match of tail.matchAll(/\r\n?|\n/g)) lines.push(match.index + match[0].length);
    const blocks: string[] = [];
    let from = 0;
    let boundary = 0;
    let count = 0;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.level !== 0 || token.nesting === 1) continue;
      const first = tokens[from];
      blocks.push(md.renderer.render(tokens.slice(from, i + 1), md.options, env));
      from = i + 1;
      if (!first.map) continue;

      const end = closedEnd(first, tail, lines);
      if (end !== undefined) {
        boundary = end;
        count = blocks.length;
        continue;
      }

      // Don't commit the previous paragraph on a provisional interrupt
      // such as "#" becoming "#tag", or a still-changing table delimiter.
      const [start] = first.map;
      const headerLines = first.type === 'table_open' ? 2 : 1;
      if (start + headerLines < lines.length) {
        boundary = lines[start];
        count = blocks.length - 1;
      }
    }
    const result = this.complete.concat(blocks);
    // Definitions produce no visible tokens. If one might still be in the
    // open block, its URL or title can change with the next delta.
    if (boundary && (!definitions || tail.lastIndexOf('[') < boundary)) {
      this.offset += boundary;
      this.complete = result.slice(0, count + this.complete.length);
      this.references = env.references;
    }
    return result;
  }

  private reset() {
    this.offset = 0;
    this.complete = [];
    this.references = undefined;
  }
}
