import type { LibraryCollection, LibraryItem } from './types';

export type Directory = { name: string; path: string; count: number; children: Directory[] };

// A trailing slash keeps directory filters distinct from collection IDs and matches whole path segments.
export function directoryTree(items: LibraryItem[]) {
  const roots: Directory[] = [];
  const byPath = new Map<string, Directory>();
  for (const { value, missing } of items) {
    if (missing || value.trashed) continue;
    let siblings = roots;
    let path = '';
    for (const name of value.path.split('/').slice(0, -1)) {
      path += name + '/';
      let directory = byPath.get(path);
      if (!directory) {
        directory = { name, path, count: 0, children: [] };
        byPath.set(path, directory);
        siblings.push(directory);
      }
      directory.count++;
      siblings = directory.children;
    }
  }
  const byName = (a: Directory, b: Directory) => a.name.localeCompare(b.name);
  roots.sort(byName);
  for (const directory of byPath.values()) directory.children.sort(byName);
  return { roots, byPath };
}

// Logical folders: identities and membership never encode a filesystem path.
export function folderRows(folders: LibraryCollection[]) {
  const visible = folders.filter((f) => !f.value.removed);
  const ids = new Set(visible.map((f) => f.id)),
    visited = new Set<string>();
  const rows: { folder: LibraryCollection; depth: number }[] = [];
  function visit(parent: string | null, depth: number) {
    for (const folder of visible
      .filter((f) => (f.value.parent && ids.has(f.value.parent) ? f.value.parent : null) === parent)
      .sort((a, b) => a.value.name.localeCompare(b.value.name))) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      rows.push({ folder, depth: Math.min(depth, 12) });
      visit(folder.id, depth + 1);
    }
  }
  visit(null, 0);
  for (const folder of visible) if (!visited.has(folder.id)) rows.push({ folder, depth: 0 });
  return rows;
}
