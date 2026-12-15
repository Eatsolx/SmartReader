import { browserSource } from '../platform/files';
import { documentPages } from './context';
import { uid, type Attachment } from './types';

const images = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const textFile =
  /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html|css|js|ts|tsx|jsx|py|rs|go|java|c|cpp|h|swift|kt|log)$/i;

export async function inlineImage(file: File) {
  if (!images.has(file.type)) throw Error('请选择 PNG、JPEG、WebP 或 GIF 图片。');
  if (file.size > 10 * 1024 * 1024) throw Error('图片最大 10 MiB。');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    // Noisy high-resolution images can exceed the portable attachment limit
    // even after downsampling. Keep the original alpha channel when possible.
    return png.length <= 14_000_000 ? png : canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    bitmap.close();
  }
}

async function pdfText(file: File) {
  const { loadPdf } = await import('../pdf/engine');
  let encrypted = false;
  const task = loadPdf(
    browserSource(file),
    () => {
      encrypted = true;
      void task.destroy();
    },
    () => {},
  );
  try {
    const pages = await documentPages(await task.promise);
    return pages.map((text, i) => `[p.${i + 1}]\n${text}`).join('\n\n');
  } catch (e) {
    if (encrypted) throw Error('附件 PDF 有密码，请先解除密码。');
    throw e;
  } finally {
    await task.destroy();
  }
}

export async function fileAttachment(file: File): Promise<Attachment> {
  if (file.size > 10 * 1024 * 1024) throw Error('单个附件最大 10 MiB。');
  const base = { id: uid(), name: file.name };
  if (images.has(file.type)) return { ...base, type: 'image', data: await inlineImage(file) };
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf && !textFile.test(file.name) && !file.type.startsWith('text/'))
    throw Error('暂支持 PDF、文本/Markdown/代码及常见图片；Office 文件请先导出 PDF。');
  const text = pdf ? await pdfText(file) : await file.text();
  if (text.includes('\0')) throw Error('此文件不是文本文件。');
  if (text.length > 1_000_000) throw Error('附件文字过多，请先拆分。');
  return { ...base, type: 'text', text };
}
