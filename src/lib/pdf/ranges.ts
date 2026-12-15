import type { DocumentSource } from '../platform/files';

const MAX_READ = 4 * 1024 * 1024;

export async function readSourceRange(
  source: DocumentSource,
  begin: number,
  end: number,
  stopped: () => boolean,
): Promise<Uint8Array | null> {
  if (
    !Number.isSafeInteger(begin) ||
    !Number.isSafeInteger(end) ||
    begin < 0 ||
    end <= begin ||
    end > source.size
  ) {
    throw new Error('PDF 请求的文件范围无效。');
  }
  const bytes = new Uint8Array(end - begin);
  for (let offset = begin; offset < end; offset += MAX_READ) {
    if (stopped()) return null;
    const limit = Math.min(end, offset + MAX_READ);
    const part = await source.read(offset, limit);
    if (stopped()) return null;
    if (part.byteLength !== limit - offset) throw new Error('文件内容已更改，请重新打开。');
    bytes.set(part, offset - begin);
  }
  return bytes;
}
