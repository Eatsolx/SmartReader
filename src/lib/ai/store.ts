import { invoke, Channel } from '@tauri-apps/api/core';
import { native } from '../platform/files';
import { apiEndpoint, delta, readSse } from './protocol';
import { validateProvider } from './providers';
import type { Provider } from './types';
type Kind = 'providers' | 'conversations' | 'preferences' | 'notes';
const sessionKeys = new Map<string, string>();
const active = new Map<string, AbortController>();
let opening: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('smartreader-ai-v1', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('records', { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(Error('无法打开本地会话数据库。'));
  }));
}
async function transaction<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('records', mode),
      r = work(tx.objectStore('records'));
    tx.oncomplete = () => resolve(r.result);
    tx.onerror = () => reject(Error('本地保存失败，请检查磁盘空间。'));
    tx.onabort = () => reject(Error('本地保存已中断。'));
  });
}
export async function list<T>(kind: Kind): Promise<T[]> {
  if (native) return invoke('ai_list', { kind });
  const rows = await transaction('readonly', (s) => s.getAll());
  return rows
    .filter((r) => r.kind === kind)
    .sort((a, b) => b.updated - a.updated)
    .map((r) => r.value);
}
export async function put(
  kind: 'conversations' | 'preferences' | 'notes',
  id: string,
  value: unknown,
): Promise<void> {
  if (native) return invoke('ai_put', { kind, id, value });
  await transaction('readwrite', (s) => s.put({ key: `${kind}:${id}`, kind, value, updated: Date.now() }));
}
export async function remove(kind: 'providers' | 'conversations', id: string): Promise<void> {
  if (native) return invoke('ai_delete', { kind, id });
  await transaction('readwrite', (s) => s.delete(`${kind}:${id}`));
  sessionKeys.delete(id);
}
export async function saveProvider(provider: Provider, key?: string): Promise<Provider> {
  validateProvider(provider);
  if (native) return invoke('ai_save_provider', { provider, key: key ?? null });
  const old = (await list<Provider>('providers')).find((p) => p.id === provider.id);
  if (old?.baseUrl !== provider.baseUrl && sessionKeys.has(provider.id) && key === undefined)
    throw Error('API 地址已变更，请重新输入密钥。');
  if (key !== undefined) sessionKeys.set(provider.id, key);
  const clean = { ...provider, hasKey: Boolean(sessionKeys.get(provider.id)) };
  await transaction('readwrite', (s) =>
    s.put({ key: `providers:${provider.id}`, kind: 'providers', value: clean, updated: Date.now() }),
  );
  return clean;
}
function headers(p: Provider): Record<string, string> {
  const key = sessionKeys.get(p.id);
  return {
    'content-type': 'application/json',
    ...(p.protocol === 'anthropic'
      ? { 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
      : {}),
    ...(key
      ? {
          [p.protocol === 'anthropic'
            ? 'x-api-key'
            : p.protocol === 'gemini'
              ? 'x-goog-api-key'
              : p.auth === 'api-key'
                ? 'api-key'
                : 'Authorization']:
            p.protocol === 'openai' || p.protocol === 'responses'
              ? p.auth === 'api-key'
                ? key
                : `Bearer ${key}`
              : key,
        }
      : {}),
  };
}
export async function models(p: Provider): Promise<string[]> {
  const data = native
    ? await invoke<Record<string, unknown>>('ai_models', { providerId: p.id })
    : await fetch(apiEndpoint(p, true), { headers: headers(p) }).then(async (r) => {
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        return r.json();
      });
  const value = data as { data?: { id: string }[]; models?: { name: string }[] };
  return [
    ...new Set(
      value.data?.map((m) => m.id) ?? value.models?.map((m) => m.name.replace(/^models\//, '')) ?? [],
    ),
  ].sort();
}
export async function stream(
  p: Provider,
  id: string,
  body: Record<string, unknown>,
  onText: (text: string) => void,
): Promise<void> {
  let received = false,
    completed = false;
  const accept = (data: string) => {
    const d = delta(data);
    if (d.text) {
      received = true;
      onText(d.text);
    }
    completed ||= d.done;
  };
  if (native) {
    const channel = new Channel<{ data: string }>();
    let failure: unknown;
    channel.onmessage = (e) => {
      try {
        accept(e.data);
      } catch (reason) {
        failure = reason;
        void cancel(id);
      }
    };
    await invoke('ai_stream', { providerId: p.id, requestId: id, body, onEvent: channel });
    if (failure) throw failure;
  } else {
    const controller = new AbortController();
    active.set(id, controller);
    try {
      const r = await fetch(apiEndpoint(p), {
        method: 'POST',
        headers: headers(p),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      await readSse(r, accept, controller.signal);
    } finally {
      active.delete(id);
    }
  }
  if (!received) throw Error('模型没有返回可显示的文字。请检查模型、协议或内容限制。');
  if (!completed) throw Error('响应意外中断；已收到的内容已保留。');
}
export async function cancel(id: string): Promise<void> {
  if (native) await invoke('ai_cancel', { requestId: id });
  else active.get(id)?.abort();
}
