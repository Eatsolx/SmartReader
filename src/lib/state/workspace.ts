import type { ReadingPosition } from './history';

export type DocumentTab = {
  key: string;
  name: string;
  fingerprint: string;
  libraryId?: string;
  position?: ReadingPosition;
  sidebar?: boolean;
  sidebarTab?: 'thumbnails' | 'outline';
  conversationId?: string;
};
export type WorkspaceState = { version: 1; active: string; tabs: DocumentTab[] };
const STORAGE = 'smartreader-next.workspace.v1';
export const emptyWorkspace = (): WorkspaceState => ({ version: 1, active: 'library', tabs: [] });

export function parseWorkspace(raw: string | null): WorkspaceState {
  try {
    const data = JSON.parse(raw ?? 'null');
    if (data?.version !== 1 || !Array.isArray(data.tabs)) return emptyWorkspace();
    const seen = new Set<string>();
    const tabs: DocumentTab[] = [];
    for (const tab of data.tabs.slice(0, 40)) {
      if (
        typeof tab?.key !== 'string' ||
        !/^(native|web|note):[\w.-]{1,180}$/.test(tab.key) ||
        seen.has(tab.key) ||
        typeof tab.name !== 'string'
      )
        continue;
      seen.add(tab.key);
      tabs.push({
        key: tab.key,
        name: tab.name.slice(0, 512),
        fingerprint: typeof tab.fingerprint === 'string' ? tab.fingerprint.slice(0, 256) : '',
        libraryId: typeof tab.libraryId === 'string' ? tab.libraryId.slice(0, 256) : undefined,
        conversationId: typeof tab.conversationId === 'string' ? tab.conversationId.slice(0, 256) : undefined,
        sidebar: Boolean(tab.sidebar),
        sidebarTab: tab.sidebarTab === 'outline' ? 'outline' : 'thumbnails',
      });
    }
    return {
      version: 1,
      tabs,
      active: data.active === 'library' || tabs.some((t) => t.key === data.active) ? data.active : 'library',
    };
  } catch {
    return emptyWorkspace();
  }
}
export function readWorkspace(): WorkspaceState {
  try {
    return parseWorkspace(localStorage.getItem(STORAGE));
  } catch {
    return emptyWorkspace();
  }
}
export function writeWorkspace(state: WorkspaceState): void {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(state));
  } catch {
    /* A full disk must not close documents. */
  }
}
export function afterClosing(tabs: DocumentTab[], key: string): string {
  const index = tabs.findIndex((t) => t.key === key);
  return tabs[index + 1]?.key ?? tabs[index - 1]?.key ?? 'library';
}
