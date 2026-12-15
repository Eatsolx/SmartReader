import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pageText } from '../pdf/text';
// Cancellation belongs to a reader, not to the shared PDF. Cache individual
// page reads so two sessions can use one document and stop independently.
const cached = new WeakMap<PDFDocumentProxy, Map<number, Promise<string>>>();
export async function documentPages(
  pdf: PDFDocumentProxy,
  stopped: () => boolean = () => false,
): Promise<string[]> {
  const cache = cached.get(pdf) ?? new Map<number, Promise<string>>();
  cached.set(pdf, cache);
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    if (stopped()) throw Error('已停止提取文档。');
    let text = cache.get(i);
    if (!text) {
      text = pdf
        .getPage(i)
        .then((page) => page.getTextContent())
        .then((content) => pageText(content.items));
      cache.set(i, text);
      text.catch(() => cache.delete(i));
      if (i % 8 === 0) await new Promise<void>((r) => setTimeout(r, 0));
    }
    pages.push(await text);
  }
  return pages;
}
export function selectContext(
  pages: string[],
  question: string,
  currentPage: number,
  budget: number,
): { text: string; included: number[]; full: boolean } {
  const limit = Math.max(1000, budget),
    all = pages.map((t, i) => `[p.${i + 1}]\n${t}`).join('\n\n');
  if (all.length <= limit) return { text: all, included: pages.map((_, i) => i + 1), full: true };
  const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
  const chinese = question.match(/[\p{Script=Han}]{2,}/gu) ?? [];
  for (const term of chinese) for (let i = 0; i < term.length - 1; i++) words.push(term.slice(i, i + 2));
  const chunks = pages
    .flatMap((text, page) => {
      const out: { page: number; text: string; score: number }[] = [];
      for (let start = 0; start < text.length; start += 1500) {
        const chunk = text.slice(start, start + 1800),
          lower = chunk.toLowerCase();
        out.push({
          page,
          text: chunk,
          score:
            (page === currentPage - 1 ? 4 : 0) +
            (page === 0 ? 1 : 0) +
            words.reduce((n, w) => n + (lower.includes(w) ? 6 : 0), 0),
        });
      }
      return out;
    })
    .sort((a, b) => b.score - a.score || a.page - b.page);
  let text = '';
  const included = new Set<number>();
  for (const chunk of chunks) {
    const header = `\n[p.${chunk.page + 1} · 相关片段]\n`,
      remaining = limit - text.length - header.length;
    if (remaining < 80) break;
    text += header + chunk.text.slice(0, remaining);
    included.add(chunk.page + 1);
  }
  return { text, included: [...included].sort((a, b) => a - b), full: false };
}
