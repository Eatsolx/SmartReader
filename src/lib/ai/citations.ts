import type { Attachment, Message } from './types';

export type Citation = Pick<Attachment, 'name' | 'documentId' | 'documentKey' | 'anchor' | 'page' | 'text'>;

// A bare page number always belongs to the active document. A named
// reference can also come from an earlier turn in the same conversation.
export function sourceFor(
  messages: Message[],
  index: number,
  documentId: string,
  page: number,
  name?: string,
): Citation | undefined {
  for (let i = index; i >= 0; --i) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const match = m.attachments.find((a) =>
      name ? a.name === name && a.documentId : a.documentId === documentId && a.page === page,
    );
    if (match || !name) return match;
  }
}

// Keep only navigation metadata in the note. In particular, don't copy
// whole papers or base64 screenshots into the notebook's citation index.
export function rememberSources(saved: Citation[], sources: Citation[]) {
  const result = new Map(saved.map((s) => [s.name, s]));
  for (const { name, documentId, documentKey } of sources) {
    if (documentId) result.set(name, { name, documentId, documentKey });
  }
  return [...result.values()];
}
