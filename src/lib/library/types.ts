export type LibraryMetadata = {
  path: string;
  title: string;
  authors: string;
  year: string;
  doi: string;
  tags: string[];
  collections: string[];
  notes: string;
  favorite: boolean;
  status: '' | 'unread' | 'reading' | 'done';
  trashed: boolean;
  fileKey: string;
};
export type Version<T> = { id: string; revision: string; parents: string[]; updated: number; value: T };
export type LibraryItem = Version<LibraryMetadata> & {
  missing: boolean;
  cloudOnly?: boolean;
  size: number;
  conflicts: number;
};
export type LibraryCollection = Version<{ name: string; removed: boolean; parent?: string | null }>;
export type LibrarySnapshot = {
  root: string | null;
  pending?: number;
  items: LibraryItem[];
  collections: LibraryCollection[];
  warnings: string[];
};
export type ImportResult = { imported: number; duplicates: number };
