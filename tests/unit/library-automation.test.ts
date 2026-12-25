import { describe, expect, it } from 'vitest';
import { directoryTree, folderRows } from '../../src/lib/library/folders';
import { metadataJobKey, needsMetadata } from '../../src/lib/library/metadataQueue';
import type { LibraryCollection, LibraryItem } from '../../src/lib/library/types';
const item: LibraryItem = {
  id: 'paper',
  revision: 'v1',
  parents: [],
  updated: 1,
  size: 42,
  missing: false,
  conflicts: 0,
  value: {
    title: 'Paper',
    authors: '',
    year: '',
    doi: '',
    path: 'p.pdf',
    fileKey: 'inode',
    notes: '',
    tags: [],
    collections: [],
    favorite: false,
    status: 'unread',
    trashed: false,
  },
};
const folder = (id: string, parent: string | null = null, removed = false): LibraryCollection => ({
  id,
  revision: id,
  parents: [],
  updated: 1,
  value: { name: id, parent, removed },
});
describe('automatic metadata and folders', () => {
  it('counts documents by full directory path, skipping missing, trashed and root-level PDFs', () => {
    const paper = (path: string) => ({ ...item, value: { ...item.value, path } });
    const { roots, byPath } = directoryTree([
      item,
      paper('B/ML/p.pdf'),
      paper('A/ML/q.pdf'),
      paper('A/r.pdf'),
      { ...paper('Old/s.pdf'), missing: true },
      { ...item, value: { ...item.value, path: 'Trash/t.pdf', trashed: true } },
    ]);
    expect(roots.map((d) => [d.name, d.count])).toEqual([
      ['A', 2],
      ['B', 1],
    ]);
    expect(roots.map((d) => d.children[0].path)).toEqual(['A/ML/', 'B/ML/']);
    expect(byPath.get('A/ML/')?.count).toBe(1);
  });
  it('recognizes both old and newly discovered PDFs without explicit import', () => {
    expect(needsMetadata({}, '/vault', item, false)).toBe(true);
    const key = metadataJobKey('/vault', item);
    expect(needsMetadata({ [key]: { local: true } }, '/vault', item, false)).toBe(false);
    expect(needsMetadata({ [key]: { local: true } }, '/vault', item, true)).toBe(true);
    expect(needsMetadata({ [key]: { local: true, online: true } }, '/vault', item, true)).toBe(false);
  });
  it('retries a changed original and does not mix libraries', () => {
    const jobs = { [metadataJobKey('/vault', item)]: { local: true, online: true } };
    expect(needsMetadata(jobs, '/other', item, true)).toBe(true);
    expect(needsMetadata(jobs, '/vault', { ...item, size: 99 }, true)).toBe(true);
  });
  it('never automatically opens missing, conflicted or index-trashed PDFs', () => {
    for (const other of [
      { ...item, missing: true },
      { ...item, conflicts: 1 },
      { ...item, value: { ...item.value, trashed: true } },
    ])
      expect(needsMetadata({}, '/vault', other, true)).toBe(false);
  });
  it('orders nested logical folders, promotes orphaned children, and bounds cycles', () => {
    expect(
      folderRows([
        folder('parent'),
        folder('child', 'parent'),
        folder('removed', null, true),
        folder('orphan', 'removed'),
      ]).map((r) => [r.folder.id, r.depth]),
    ).toEqual([
      ['orphan', 0],
      ['parent', 0],
      ['child', 1],
    ]);
    expect(folderRows([folder('a', 'b'), folder('b', 'a')])).toHaveLength(2);
  });
});
