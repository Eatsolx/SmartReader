import { SvelteMap } from 'svelte/reactivity';
import { newConversation, type Conversation } from './types';
import { isBlankConversation } from './conversations';
import * as store from './store';
import { deleteRemote } from './opencode';

const key = 'smartreader-next.document-sessions.v1';
export class Sessions {
  items = $state<Conversation[]>([]);
  current = $state<Conversation>(newConversation());
  errors = new SvelteMap<string, string>();
  private selected = new Map<string, string>();
  private writes = new Map<string, Promise<void>>();
  private removed = new Set<string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  async load() {
    this.items = await store.list<Conversation>('conversations');
    for (const c of this.items) {
      if (c.preparing) {
        if (!c.draft && !c.draftAttachments.length) {
          c.draft = c.preparing.text;
          c.draftAttachments = c.preparing.attachments;
        } else c.queued = [c.preparing, ...(c.queued ?? [])];
        c.preparing = undefined;
      }
      for (const m of c.messages)
        if (m.status === 'streaming' && (!c.remote || !m.request)) m.status = 'stopped';
    }
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? '{}');
      for (const [id, value] of Object.entries(data))
        if (typeof value === 'string') this.selected.set(id, value);
    } catch {
      /* History is authoritative if the selection cache is damaged. */
    }
  }
  activate(c: Conversation) {
    if (!this.items.some((item) => item.id === c.id)) this.items.unshift(c);
    this.current = this.items.find((item) => item.id === c.id)!;
    this.current.unread = false;
    this.selected.delete(c.documentId);
    this.selected.set(c.documentId, c.id);
    try {
      localStorage.setItem(key, JSON.stringify(Object.fromEntries([...this.selected].slice(-500))));
    } catch {
      /* best effort */
    }
    this.items = this.items.filter((item) => item.id === c.id || !isBlankConversation(item));
  }
  restore(id: string, name: string, provider: string, fresh = false) {
    const candidates = this.items
      .filter((c) => c.documentId === id && !c.archived)
      .sort((a, b) => b.updated - a.updated);
    const selected = candidates.find((c) => c.id === this.selected.get(id)) ?? candidates[0];
    this.activate(!fresh && selected ? selected : newConversation(id, name, provider));
  }
  report(c: Conversation, e: unknown) {
    this.errors.set(c.id, e instanceof Error ? e.message : String(e));
  }
  schedule(c: Conversation) {
    clearTimeout(this.timers.get(c.id));
    this.timers.set(
      c.id,
      setTimeout(() => void this.save(c).catch(() => {}), 180),
    );
  }
  async flush() {
    const pending = this.items.filter(
      (c) =>
        c === this.current ||
        c.preparing ||
        this.timers.has(c.id) ||
        this.writes.has(c.id) ||
        c.messages.at(-1)?.status === 'streaming',
    );
    await Promise.all(pending.map((c) => this.save(c)));
  }
  async save(c: Conversation) {
    clearTimeout(this.timers.get(c.id));
    this.timers.delete(c.id);
    if (this.removed.has(c.id)) return;
    // Serialize per session, not globally. Snapshot before the first await:
    // Svelte proxies cannot be written directly to IndexedDB.
    const snapshot = $state.snapshot(c);
    const pending = (this.writes.get(c.id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (this.removed.has(c.id)) return;
        if (isBlankConversation(snapshot)) await store.remove('conversations', c.id);
        else await store.put('conversations', c.id, snapshot);
      });
    this.writes.set(c.id, pending);
    try {
      await pending;
    } catch (e) {
      this.report(c, e);
      throw e;
    } finally {
      if (this.writes.get(c.id) === pending) this.writes.delete(c.id);
    }
  }
  async remove(c: Conversation) {
    await deleteRemote(c);
    this.removed.add(c.id);
    clearTimeout(this.timers.get(c.id));
    this.timers.delete(c.id);
    await this.writes.get(c.id)?.catch(() => {});
    try {
      await store.remove('conversations', c.id);
    } catch (e) {
      this.removed.delete(c.id);
      throw e;
    }
    this.items = this.items.filter((item) => item.id !== c.id);
  }
}
