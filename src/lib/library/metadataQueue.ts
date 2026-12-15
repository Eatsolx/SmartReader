import type { LibraryItem } from './types';
const KEY = 'smartreader-next.metadata-jobs.v1';
type Completed = Record<string, { local?: boolean; online?: boolean }>;
export function metadataJobKey(root: string, item: LibraryItem): string {
  return JSON.stringify([root, item.id, item.size, item.value.fileKey]);
}
export function readMetadataJobs(): Completed {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
export function saveMetadataJobs(jobs: Completed) {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(jobs).slice(-10000))));
  } catch {
    /* A full cache only causes recognition to be repeated next launch. */
  }
}
export function needsMetadata(jobs: Completed, root: string, item: LibraryItem, online: boolean): boolean {
  if (item.missing || item.cloudOnly || item.conflicts || item.value.trashed) return false;
  const completed = jobs[metadataJobKey(root, item)];
  return !completed?.local || (online && !completed?.online);
}
