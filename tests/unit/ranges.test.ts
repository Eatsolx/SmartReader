import { describe, expect, it, vi } from 'vitest';
import { readSourceRange } from '../../src/lib/pdf/ranges';
import type { DocumentSource } from '../../src/lib/platform/files';

function source(size: number): DocumentSource {
  return {
    name: 'test.pdf',
    size,
    read: vi.fn(async (begin, end) => new Uint8Array(end - begin).fill(7)),
    close: async () => {},
  };
}

describe('bounded local range transport', () => {
  it('splits large requests at the native 4 MiB bound', async () => {
    const file = source(5 * 1024 * 1024);
    const data = await readSourceRange(file, 0, file.size, () => false);
    expect(data?.length).toBe(file.size);
    expect(data?.at(-1)).toBe(7);
    expect(file.read).toHaveBeenCalledTimes(2);
    expect(file.read).toHaveBeenNthCalledWith(1, 0, 4 * 1024 * 1024);
  });
  it('rejects truncated files instead of silently padding with zeros', async () => {
    const file = source(100);
    file.read = async () => new Uint8Array(2);
    await expect(readSourceRange(file, 0, 100, () => false)).rejects.toThrow('文件内容已更改');
  });
  it('does not read a closed document or accept out-of-file ranges', async () => {
    const file = source(100);
    expect(await readSourceRange(file, 0, 100, () => true)).toBeNull();
    expect(file.read).not.toHaveBeenCalled();
    await expect(readSourceRange(file, 0, 101, () => false)).rejects.toThrow('范围无效');
  });
});
