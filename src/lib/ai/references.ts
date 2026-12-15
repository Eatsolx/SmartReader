import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DocumentTab } from '../state/workspace';
import type { Notebook } from '../markdown/notes.svelte';
import { reopenNative } from '../platform/files';
import * as library from '../library/store';
import { documentPages, selectContext } from './context';
import { uid, type Attachment } from './types';
import type { Citation } from './citations';

type Reference = { name: string; load: () => Promise<Attachment> };

export async function referenceList(
  tabs: DocumentTab[],
  notebook: Notebook,
  lookup: (key: string) => PDFDocumentProxy | undefined,
) {
  const items: Reference[] = [];
  await notebook.load();
  const names = new Set<string>();
  function unique(title: string) {
    const base = title.replace(/[\[\]\r\n]/g, ' ').slice(0, 160);
    let name = base;
    for (let i = 2; names.has(name); i++) name = `${base} (${i})`;
    names.add(name);
    return name;
  }
  for (const note of notebook.notes.values()) {
    const name = unique(note.data.name);
    items.push({
      name,
      load: async () => ({
        id: uid(),
        type: 'text',
        name,
        documentId: note.key,
        documentKey: note.key,
        text: selectContext(note.data.text.split(/\n\s*\n/), '', 1, 24000).text,
      }),
    });
  }
  function add(title: string, key?: string, libraryId?: string) {
    const name = unique(title);
    items.push({
      name,
      async load() {
        const extract = async (pdf: PDFDocumentProxy, documentKey?: string): Promise<Attachment> => ({
          id: uid(),
          type: 'text',
          name,
          documentId: pdf.fingerprints[0] ?? undefined,
          documentKey,
          text: selectContext(await documentPages(pdf), '', 1, 24000).text,
        });
        const cached = key && lookup(key);
        if (cached) return extract(cached, key);
        const { loadPdf } = await import('../pdf/engine');
        const source = libraryId ? await library.open(libraryId, true) : await reopenNative(key!);
        const task = loadPdf(
          source,
          () => void task.destroy(),
          () => {},
        );
        try {
          return await extract(await task.promise, source.key);
        } finally {
          await task.destroy().catch(() => {});
          await source.close();
        }
      },
    });
  }
  for (const tab of tabs) if (!tab.key.startsWith('note:')) add(tab.name, tab.key, tab.libraryId);
  const snapshot = await library.snapshot(false).catch(() => null);
  for (const item of snapshot?.items ?? []) {
    if (!item.missing && !item.value.trashed && !tabs.some((t) => t.libraryId === item.id))
      add(item.value.title || item.value.path, undefined, item.id);
  }
  return items;
}

export function flashArea(page: number, rotation: number, attachment?: Citation) {
  const anchor = attachment?.anchor;
  if (!anchor?.area || anchor.rotation !== rotation || attachment?.page !== page) return;
  const host = document.querySelector<HTMLElement>(`.reading-pane.active .pdf-page[data-page="${page}"]`);
  if (!host) return;
  const [left, top, width, height] = anchor.area.map((v) => `${v * 100}%`);
  const mark = document.createElement('div');
  Object.assign(mark.style, {
    position: 'absolute',
    pointerEvents: 'none',
    left,
    top,
    width,
    height,
    background: '#ffcf3860',
    borderRadius: '3px',
    zIndex: '6',
  });
  host.append(mark);
  mark.scrollIntoView({ block: 'center' });
  const remove = () => mark.remove();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) setTimeout(remove, 2000);
  else mark.animate([{ opacity: 1, offset: 0.65 }, { opacity: 0 }], 2000).finished.then(remove, remove);
}
