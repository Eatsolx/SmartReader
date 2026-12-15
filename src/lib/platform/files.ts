import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type NativeDocument = { id: number; name: string; size: number; key?: string };
export type Preparation = { requestId: string; phase: 'preparing' | 'downloading' | 'opening' };
export type DocumentSource = {
  id?: number;
  key?: string;
  libraryId?: string;
  name: string;
  size: number;
  read: (begin: number, end: number) => Promise<Uint8Array>;
  close: () => Promise<void>;
};

export const native = isTauri();

export function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    if (error.name === 'InvalidPDFException') return '这个 PDF 已损坏或无法解析。';
    if (error.name === 'PasswordException') return '无法解锁这份 PDF，请重新打开并输入密码。';
    return error.message;
  }
  return '无法打开这份 PDF。';
}

export function downloadText(name: string, text: string, type = 'text/markdown') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type }));
  link.href = url;
  link.download = name.replace(/[/\\:*?"<>|]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function setNativeTheme(dark: boolean): Promise<void> {
  if (native) await invoke('set_appearance', { dark });
}

export function browserSource(file: File): DocumentSource {
  return {
    name: file.name,
    key: `web:${encodeURIComponent(file.name).replace(/[^\w.-]/g, '_')}-${file.size}-${file.lastModified}`.slice(
      0,
      184,
    ),
    size: file.size,
    read: async (begin, end) => new Uint8Array(await file.slice(begin, end).arrayBuffer()),
    close: async () => {},
  };
}

export function nativeSource(info: NativeDocument): DocumentSource {
  return {
    ...info,
    read: async (begin, end) => {
      const bytes = await invoke<ArrayBuffer>('read_document_range', {
        id: info.id,
        offset: begin,
        length: end - begin,
      });
      return new Uint8Array(bytes);
    },
    close: () => invoke('close_document', { id: info.id }),
  };
}

export async function reopenNative(key: string): Promise<DocumentSource> {
  if (!native || !key.startsWith('native:')) throw Error('请重新选择这份文件；浏览器不会保留文件访问权限。');
  return nativeSource(
    await invoke<NativeDocument>('reopen_document', { key, requestId: crypto.randomUUID() }),
  );
}

export async function pickNative(requestId: string): Promise<DocumentSource | null> {
  const info = await invoke<NativeDocument | null>('pick_document', { requestId });
  return info ? nativeSource(info) : null;
}

export async function cancelPreparation(requestId: string): Promise<void> {
  await invoke('cancel_preparation', { requestId });
}

export async function subscribeNative(
  onDocument: (source: DocumentSource) => void,
  onAction: (action: string) => void,
  onError: (error: string) => void,
  onPreparation: (status: Preparation) => void,
  onPreparationFinished: (requestId: string) => void,
  onAttachments: (files: Promise<File[]>) => void,
  flush: () => Promise<void>,
): Promise<() => void> {
  let lastId = 0;
  const accept = (info: NativeDocument | null) => {
    if (!info || info.id === lastId) return;
    lastId = info.id;
    onDocument(nativeSource(info));
  };
  let quitting = false;
  const removers = await Promise.all([
    listen('reader-quit', async () => {
      if (quitting) return;
      quitting = true;
      try {
        await flush();
        await invoke('finish_quit');
      } catch (e) {
        quitting = false;
        onError(`草稿保存失败：${e}`);
      }
    }),
    listen<[number, number, number]>('reader-drop', ({ payload: [id, x, y] }) => {
      const chat = !!document.elementFromPoint(x, y)?.closest('.ai-panel');
      const batch = invoke<string[]>('route_drop', { id, chat });
      if (!chat) {
        void batch.catch((e) => onError(String(e)));
        return;
      }
      onAttachments(
        batch.then((names) =>
          Promise.all(
            names.map(async (name, index) => {
              const bytes = await invoke<ArrayBuffer>('drop_bytes', { id, index });
              const ext = name.split('.').pop()?.toLowerCase() ?? '';
              const images: Record<string, string> = {
                png: 'png',
                jpg: 'jpeg',
                jpeg: 'jpeg',
                gif: 'gif',
                webp: 'webp',
              };
              return new File([bytes], name, { type: images[ext] ? `image/${images[ext]}` : '' });
            }),
          ),
        ),
      );
    }),
    listen<NativeDocument>('reader-document', (event) => {
      void invoke<NativeDocument | null>('take_pending_document').then((pending) =>
        accept(pending ?? event.payload),
      );
    }),
    listen<string>('reader-action', (event) => onAction(event.payload)),
    listen<string>('reader-error', (event) => onError(event.payload)),
    listen<Preparation>('reader-preparation', (event) => onPreparation(event.payload)),
    listen<string>('reader-preparation-finished', (event) => onPreparationFinished(event.payload)),
  ]);
  accept(await invoke<NativeDocument | null>('take_pending_document'));
  const pending = await invoke<Preparation | null>('pending_preparation');
  if (pending) onPreparation(pending);
  await invoke('frontend_ready');
  return () => removers.forEach((remove) => remove());
}

export async function openExternal(url: string): Promise<void> {
  const parsed = new URL(url);
  if (!['https:', 'http:', 'mailto:'].includes(parsed.protocol)) return;
  if (native) await invoke('open_external', { url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
