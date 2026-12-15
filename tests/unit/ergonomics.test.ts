import { describe, expect, it } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { newConversation } from '../../src/lib/ai/types';
import { hasConversation, hasDraft, isBlankConversation } from '../../src/lib/ai/conversations';
import { panelWidth } from '../../src/lib/state/panels';
import {
  identifiers,
  fillBibliography,
  titleSimilarity,
  extractBibliography,
} from '../../src/lib/library/metadata';
import type { LibraryMetadata } from '../../src/lib/library/types';

describe('session lifecycle and sidebar boundaries', () => {
  it('distinguishes sent history, attachment drafts and disposable empty sessions', () => {
    const c = newConversation('pdf', 'Paper', 'provider');
    expect(isBlankConversation(c)).toBe(true);
    expect(hasConversation(c)).toBe(false);
    c.draft = '  ';
    expect(hasDraft(c)).toBe(false);
    c.draft = 'Unsent';
    expect(hasDraft(c)).toBe(true);
    expect(hasConversation(c)).toBe(false);
    c.draft = '';
    c.draftAttachments.push({ id: 'file', name: 'note', type: 'text', text: 'Evidence' });
    expect(hasDraft(c)).toBe(true);
    expect(isBlankConversation(c)).toBe(false);
    c.messages.push({ id: 'question', role: 'user', text: 'Question', attachments: [], created: 1 });
    expect(hasConversation(c)).toBe(true);
  });
  it('bounds pointer, keyboard and corrupted persisted widths', () => {
    expect(panelWidth(-1, 'left')).toBe(180);
    expect(panelWidth(9999, 'right')).toBe(680);
    expect(panelWidth(NaN, 'left')).toBe(236);
    expect(panelWidth(Infinity, 'right')).toBe(420);
    expect(panelWidth(250.6, 'left')).toBe(251);
  });
});
describe('bibliographic recognition', () => {
  it('extracts DOI/arXiv identifiers without uploading body text', () => {
    expect(identifiers('doi: 10.1234/ABC.123). arXiv:2401.12345v2')).toEqual({
      doi: '10.1234/ABC.123',
      arxiv: '2401.12345v2',
    });
    expect(identifiers('https://arxiv.org/abs/cs/9901001')).toEqual({ doi: '', arxiv: 'cs/9901001' });
  });
  it('fills absent fields but preserves user metadata, tags, notes and original paths', () => {
    const old: LibraryMetadata = {
      path: 'Paper.pdf',
      title: 'My edited title',
      authors: '',
      year: '2020',
      doi: '',
      tags: ['tag'],
      collections: [],
      notes: 'Private',
      favorite: false,
      status: 'unread',
      trashed: false,
      fileKey: '',
    };
    const next = fillBibliography(old, {
      title: 'Published title',
      authors: 'A Reader',
      year: '2026',
      doi: '10.1234/x',
    });
    expect(next.title).toBe(old.title);
    expect(next.year).toBe('2020');
    expect(next.authors).toBe('A Reader');
    expect(next.notes).toBe('Private');
    expect(next.path).toBe('Paper.pdf');
    expect(old.authors).toBe('');
    expect(
      fillBibliography(
        { ...old, title: 'Paper' },
        { title: 'Published title', authors: '', year: '', doi: '' },
      ).title,
    ).toBe('Published title');
  });
  it('requires strong title agreement for unattended online matching', () => {
    expect(titleSimilarity('A Study of Reading', 'A study of reading.')).toBe(1);
    expect(titleSimilarity('A study of reading', 'Unrelated physics experiment')).toBe(0);
  });
  it('reads local Info and first-page text without mistaking creation date for publication year', async () => {
    const pdf = {
      getMetadata: async () => ({
        info: { Title: 'A real paper', Author: 'A Reader', CreationDate: 'D:20261119' },
      }),
      getPage: async () => ({
        getTextContent: async () => ({
          items: [{ str: 'doi:10.1234/abc', transform: [1, 0, 0, 12, 0, 0], height: 12 }],
        }),
      }),
    } as unknown as PDFDocumentProxy;
    await expect(extractBibliography(pdf, 'file.pdf')).resolves.toEqual({
      title: 'A real paper',
      authors: 'A Reader',
      doi: '10.1234/abc',
      arxiv: '',
      year: '',
    });
  });
});
