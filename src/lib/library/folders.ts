import type { LibraryCollection } from './types';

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
