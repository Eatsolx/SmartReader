import { invoke } from '@tauri-apps/api/core';
import { SvelteMap } from 'svelte/reactivity';
import { downloadText, native, reopenNative, type DocumentSource } from '../platform/files';
import { list, put } from '../ai/store';
import { uid } from '../ai/types';
import type { EditorState } from '@codemirror/state';
import type { Citation } from '../ai/citations';

type Snapshot = {
  id: string;
  name: string;
  diskKey?: string;
  parent?: string;
  parentKey?: string;
  text: string;
  original: string;
  cursor: number;
  scroll: number;
  source: boolean;
  version: string;
  references?: Citation[];
};
function editorText(raw: string) {
  return raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}
export class Note {
  data = $state<Snapshot>({
    id: uid(),
    name: '未命名.md',
    text: '',
    original: '',
    cursor: 0,
    scroll: 0,
    source: false,
    version: uid(),
  });
  error = $state('');
  saving = $state(false);
  checked = false;
  revision = $state(0);
  state?: EditorState;
  private timer?: ReturnType<typeof setTimeout>;
  private pending = Promise.resolve();
  private lastCheckpoint?: string;
  get key() {
    return `note:${this.data.id}`;
  }
  get dirty() {
    return this.data.text !== editorText(this.data.original);
  }
  get output() {
    const { original, text } = this.data;
    const bom = original.startsWith('\ufeff') ? '\ufeff' : '';
    if (!this.dirty) return original;
    const eol = original.match(/\r\n?|\n/)?.[0] ?? '\n';
    return bom + text.replace(/\n/g, eol);
  }
  constructor(init: Partial<Snapshot> = {}) {
    Object.assign(this.data, init);
  }
  update(text: string) {
    this.data.text = text;
    this.data.version = uid();
    this.schedule();
  }
  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 450);
  }
  flush(manual = false, as = false) {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = this.pending.then(async () => {
      try {
        await this.checkpoint();
        if (!manual && (!native || !this.dirty || !this.data.diskKey || this.error)) return;
        const text = this.output;
        this.saving = true;
        if (native) {
          const saved = await invoke<{ key: string; name: string } | null>('save_markdown', {
            key: as ? null : (this.data.diskKey ?? null),
            name: this.data.name,
            text,
            expected: this.data.original,
          });
          if (!saved) return;
          this.data.diskKey = saved.key;
          this.data.name = saved.name;
        } else {
          downloadText(this.data.name, text);
        }
        this.data.original = text;
        this.error = '';
        await this.checkpoint();
      } catch (e) {
        this.error = String(e);
      } finally {
        this.saving = false;
      }
    });
    return this.pending;
  }
  async checkpoint() {
    const snapshot = $state.snapshot(this.data);
    await put('notes', snapshot.id, snapshot);
    this.lastCheckpoint = snapshot.version;
  }
  async beforeQuit() {
    if (this.timer) await this.flush();
    await this.pending;
    if (this.dirty && this.lastCheckpoint !== this.data.version) await this.checkpoint();
  }
  async refresh(source?: DocumentSource) {
    const file = source ?? (native && this.data.diskKey ? await reopenNative(this.data.diskKey) : undefined);
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw Error('文档超过 8 MiB。');
      const data = new Uint8Array(file.size);
      for (let start = 0; start < file.size; start += 1024 * 1024)
        data.set(await file.read(start, Math.min(start + 1024 * 1024, file.size)), start);
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
      if (raw.includes('\0')) throw Error('不是 UTF-8 Markdown 文件。');
      if (raw !== this.data.original) {
        if (this.dirty && raw !== this.output) {
          this.error = '原件已更改，已恢复本地草稿。请另存为。';
          return;
        }
        this.data.original = raw;
        this.data.text = editorText(raw);
        this.data.version = uid();
        this.state = undefined;
        this.revision++;
      }
      this.data.diskKey = file.key;
      this.data.name = file.name;
      this.checked = true;
      this.error = '';
    } finally {
      await file.close();
    }
  }
}

export class Notebook {
  readonly notes = new SvelteMap<string, Note>();
  private loading?: Promise<void>;
  load() {
    return (this.loading ??= list<Snapshot>('notes').then((rows) => {
      for (const row of rows) {
        const note = new Note(row);
        this.notes.set(note.key, note);
      }
    }));
  }
  async open(source: DocumentSource) {
    await this.load();
    const note = [...this.notes.values()].find((n) => n.data.diskKey === source.key) ?? new Note();
    await note.refresh(source);
    await note.checkpoint();
    this.notes.set(note.key, note);
    return note;
  }
  async create(parent?: string, name?: string) {
    await this.load();
    const existing = parent && [...this.notes.values()].find((n) => n.data.parent === parent);
    if (existing) return existing;
    const note = new Note({ parent, name: name ?? `未命名 ${this.notes.size + 1}.md` });
    await note.checkpoint();
    this.notes.set(note.key, note);
    return note;
  }
}
