import { invoke } from '@tauri-apps/api/core';
import { native, nativeSource } from '../platform/files';
import type { NativeDocument } from '../platform/files';
import type { ImportResult, LibraryMetadata, LibrarySnapshot, Version } from './types';
import type { Bibliography, MetadataCandidate } from './metadata';

export const supported = native;
export const lookupMetadata = (query: Pick<Bibliography, 'doi' | 'title' | 'arxiv'>) =>
  invoke<MetadataCandidate[]>('metadata_lookup', { query });
export async function snapshot(scan = true): Promise<LibrarySnapshot> {
  if (!native) return { root: null, items: [], collections: [], warnings: [] };
  return invoke('library_snapshot', { scan });
}
export const recent = () => invoke<string[]>('library_recent');
export const forget = (path: string) => invoke<void>('library_forget', { path });
export const choose = (recent: string | null = null) =>
  invoke<LibrarySnapshot | null>('library_choose', { recent });
export const save = (id: string, revision: string, value: LibraryMetadata) =>
  invoke<void>('library_update', { id, revision, value });
export const history = (id: string) => invoke<Version<LibraryMetadata>[]>('library_history', { id });
export const restore = (id: string, revision: string) =>
  invoke<void>('library_restore_version', { id, revision });
export const collection = (name: string, remove: string | null = null, parent: string | null = null) =>
  invoke<void>('library_collection', { name, remove, parent });
export const reveal = (id: string | null = null) => invoke<void>('library_reveal', { id });
export const importPdf = () => invoke<ImportResult | null>('library_import_pdf');
export const importCurrent = (documentId: number) =>
  invoke<ImportResult>('library_import_current', { documentId });
export const importPackage = () => invoke<ImportResult | null>('library_import_package');
export const exportPackage = (selected: string[] = []) =>
  invoke<string | null>('library_export', { selected });
export const relink = (id: string) => invoke<boolean>('library_relink', { id });
export async function open(id: string, background = false) {
  const info = await invoke<NativeDocument>('library_open', {
    id,
    requestId: `${background ? 'metadata:' : 'library-'}${crypto.randomUUID()}`,
  });
  return { ...nativeSource(info), libraryId: id };
}
