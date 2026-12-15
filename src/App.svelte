<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
  import {
    native,
    errorMessage,
    browserSource,
    pickNative,
    subscribeNative,
    setNativeTheme,
    cancelPreparation,
    reopenNative,
  } from './lib/platform/files';
  import type { DocumentSource, Preparation } from './lib/platform/files';
  import { mac, shortcut } from './lib/platform/desktop';
  import type { ReadingPosition } from './lib/state/history';
  import type { PageSize } from './lib/state/layout';
  import { SvelteMap } from 'svelte/reactivity';
  import { arrange, divide, removeTile, neighbor, type Layout, type Direction } from './lib/state/tiling';
  import PdfViewport from './components/PdfViewport.svelte';
  import TileDivider from './components/TileDivider.svelte';
  import SplitMenu from './components/SplitMenu.svelte';
  import PanePicker from './components/PanePicker.svelte';
  import Icon from './components/Icon.svelte';
  import Thumbnail from './components/Thumbnail.svelte';
  import ZoomControl from './components/ZoomControl.svelte';
  import { shortcutAction } from './lib/state/shortcuts';
  import { findTextMatches, pageText } from './lib/pdf/text';
  import { readTheme, applyTheme } from './lib/state/theme';
  import AiWorkspace from './components/AiWorkspace.svelte';
  import type Editor from './components/NoteEditor.svelte';
  import { Notebook, type Note } from './lib/markdown/notes.svelte';
  import { flashArea, referenceList } from './lib/ai/references';
  import { rememberSources, type Citation } from './lib/ai/citations';
  import LibraryWorkspace from './components/LibraryWorkspace.svelte';
  import PanelDivider from './components/PanelDivider.svelte';
  import DocumentInspector from './components/DocumentInspector.svelte';
  import { readPanels, savePanels, panelWidth } from './lib/state/panels';
  import { invoke } from '@tauri-apps/api/core';
  import './macos.css';
  import './ai.css';
  import { readWorkspace, writeWorkspace, afterClosing } from './lib/state/workspace';
  import type { DocumentTab } from './lib/state/workspace';
  import './workspace.css';
  import './conversation.css';
  import { glint } from './lib/glint';

  type Outline = { title: string; dest: unknown; depth: number };
  type OutlineNode = { title: string; dest: unknown; items: OutlineNode[] };
  type Match = { page: number; snippet: string };
  let input: HTMLInputElement;
  let searchInput = $state<HTMLInputElement>();
  let passwordInput = $state<HTMLInputElement>();
  let candidate: { task: PDFDocumentLoadingTask; source: DocumentSource } | null = null;
  let loading = $state(false);
  let choosing = $state(false);
  let preparing = $state<Preparation | null>(null);
  let activeSelection: string | null = null;
  const cancelledRequests = new Set<string>();
  let preparationTimer: ReturnType<typeof setTimeout>;
  let error = $state('');
  let dragging = $state(false);
  let toolbar = $state(false);
  let topChromeVisible = $state(false);
  let more = $state(false);
  let zoomOpen = $state(false);
  let theme = $state(readTheme());
  let workspace = $state<AiWorkspace>();
  const initialWorkspace = readWorkspace();
  let tabs = $state<DocumentTab[]>(initialWorkspace.tabs);
  class Pane {
    key = $state('library');
    viewer = $state<PdfViewport>();
    editor = $state<Editor>();
    readonly positions = new Map<string, ReadingPosition>();
    readonly id: number;
    constructor(id: number) {
      this.id = id;
    }
  }
  const panes = new SvelteMap([[0, new Pane(0)]]);
  let tree = $state<Layout>(0);
  let activeId = $state(0),
    nextId = 1;
  let surfaceWidth = $state(innerWidth),
    surfaceHeight = $state(innerHeight);
  const arranged = $derived(arrange(tree, surfaceWidth, surfaceHeight));
  const tiled = $derived(panes.size > 1);
  let picking = $state(false);
  const active = $derived(panes.get(activeId)!);
  const activeTab = $derived(active.key);
  const viewer = $derived(active.viewer);
  const view = $derived(viewer?.info());
  const currentPage = $derived(view?.currentPage ?? 1);
  const currentScale = $derived(view?.currentScale ?? 1);
  const rotation = $derived(view?.rotation ?? 0);
  const zoom = $derived(view?.zoom ?? 'width');
  const title = $derived(tabs.find((t) => t.key === activeTab)?.name ?? '');
  const editor = $derived(active.editor);
  const previewing = $derived(editor?.isPreview() ?? false);
  const notebook = new Notebook();
  const note = $derived(notebook.notes.get(activeTab));
  let NoteEditor = $state.raw<typeof Editor>();
  let previousLocation = $state<string>();
  $effect(() => {
    for (const tab of tabs) {
      const entry = notebook.notes.get(tab.key);
      if (entry) tab.name = entry.data.name;
    }
  });
  let libraryOpen = $state(true);
  let focusMode = $state(false);
  let pendingName = $state('');
  let autoExpand = $state(localStorage.getItem('smartreader-next.auto-expand') === 'true');
  let windowWidth = $state(innerWidth);
  const resources = new SvelteMap<
    string,
    {
      pdf: PDFDocumentProxy;
      task: PDFDocumentLoadingTask;
      source: DocumentSource;
      sizes: PageSize[];
      outline: Outline[];
      query: string;
      used: number;
    }
  >();
  const resource = $derived(resources.get(activeTab));
  const pdf = $derived(resource?.pdf ?? null);
  const source = $derived(resource?.source);
  const outline = $derived(resource?.outline ?? []);
  const previewBar = $derived((!!pdf || tiled || previewing) && !libraryOpen && !focusMode);
  $effect(() => {
    if (native && mac)
      void invoke('show_library_chrome', { visible: libraryOpen || previewBar }).catch(console.error);
  });
  let aiOpen = $state(false);
  let infoOpen = $state(false),
    libraryWorkspace = $state<{ revealItem: (id?: string) => Promise<void>; pauseMetadata: () => void }>();
  const inspectorOpen = $derived(aiOpen || infoOpen);
  let panels = $state(readPanels());
  function resizePanel(side: 'left' | 'right', value: number) {
    panels[side] = panelWidth(value, side);
    savePanels(panels);
  }
  $effect(() => {
    if (!native) return;
    const enabled = autoExpand && !libraryOpen && !focusMode,
      left = sidebar,
      right = inspectorOpen;
    const padding = untrack(
      () => (enabled && left ? panels.left : 0) + (enabled && right ? panels.right : 0),
    );
    const timer = setTimeout(() => {
      void invoke('workspace_panels', { padding }).catch(() => {});
    }, 100);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    if (windowWidth - panels.left - panels.right < 430 && sidebar && inspectorOpen)
      untrack(() => fitPanels('right'));
  });
  $effect(() => {
    const tab = tabs.find((t) => t.key === activeTab);
    if (tab && pdf) {
      tab.sidebar = sidebar;
      tab.sidebarTab = sidebarTab;
    }
    writeWorkspace({ version: 1, active: libraryOpen ? 'library' : activeTab, tabs });
  });
  function fitPanels(preferred: 'left' | 'right') {
    if (windowWidth - panels.left - panels.right < 430 && sidebar && inspectorOpen) {
      if (preferred === 'left') {
        workspace?.command('hide');
        infoOpen = false;
      } else sidebar = false;
    }
  }
  function inspectInfo() {
    workspace?.command('hide');
    infoOpen = !infoOpen;
    fitPanels('right');
  }
  async function editDocumentInfo() {
    await showLibrary();
    await libraryWorkspace?.revealItem(tabs.find((t) => t.key === activeTab)?.libraryId);
  }
  function dismissPopover(event: PointerEvent) {
    const el = event.target instanceof Element ? event.target : null;
    if (!el) return;
    if (!el.closest('.pane-picker,.pane-title')) picking = false;
    if (!el.closest('.toolbar-zone')) {
      more = false;
      zoomOpen = false;
    }
    if (!el.closest('.search-panel') && !query.trim()) searchOpen = false;
  }
  const documentHandle = $derived(source?.id);
  let sidebar = $state(false);
  let sidebarTab = $state<'thumbnails' | 'outline'>('thumbnails');
  let thumbnailRoot = $state<HTMLDivElement>();
  let searchOpen = $state(false);
  let query = $state('');
  let searching = $state(false);
  let matches = $state<Match[]>([]);
  let matchIndex = $state(0);
  let password = $state('');
  let passwordError = $state(false);
  let passwordSubmit = $state.raw<((password: string) => void) | null>(null);
  let keyboardMode = $state(false);
  let generation = 0;
  let searchGeneration = 0;
  let toolbarZone = $state<HTMLDivElement>();
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let textCache = new Map<number, string>();
  // Tab switches restore the reading position before ResizeObserver fires.
  // Use the same fixed heights as the window chrome, including on that first frame.
  const windowStyle = getComputedStyle(document.documentElement);
  const barHeight = parseFloat(windowStyle.getPropertyValue('--bar-height'));
  const tabsHeight = parseFloat(windowStyle.getPropertyValue('--tabs-height'));
  const chromeHeight = $derived(previewBar && !tiled ? barHeight + (tabs.length > 1 ? tabsHeight : 0) : 0);
  function goTo(page: number, push = false) {
    viewer?.goTo(page, push);
  }
  function stashCurrent() {
    if (viewer) active.positions.set(activeTab, viewer.position());
    viewer?.remember();
    if (resource) {
      resource.query = query;
      resource.used = Date.now();
    }
  }

  async function trimResources() {
    const inactive = [...resources]
      .filter(([, r]) => !workspace?.retains(r.pdf))
      .sort((a, b) => a[1].used - b[1].used);
    while (resources.size > 3 && inactive.length) {
      const [key, resource] = inactive.shift()!;
      // Browser File objects have no persistent permission; retain their source.
      if (
        !key.startsWith('native:') ||
        [...panes.values()].some((p) => p.key === key) ||
        workspace?.retains(resource.pdf)
      )
        continue;
      resources.delete(key);
      await resource.task.destroy().catch(() => {});
      await resource.source.close();
    }
  }

  let navigationRequest = 0;
  function focusPane(id: number, keyboard = false) {
    if (!panes.has(id) || loading || preparing) return;
    if (id !== activeId) {
      picking = false;
      navigationRequest++;
      void workspace?.prepareSwitch().catch((reason) => (error = errorMessage(reason)));
      stashCurrent();
      activeId = id;
      textCache.clear();
      query = '';
      searchOpen = more = zoomOpen = false;
      if (note) infoOpen = false;
      const tab = tabs.find((t) => t.key === activeTab);
      sidebar = tab?.sidebar ?? false;
      sidebarTab = tab?.sidebarTab ?? 'thumbnails';
    }
    if (keyboard)
      void tick().then(() => {
        if (activeId !== id) return;
        if (editor) editor.focusContent();
        else
          document
            .querySelector<HTMLElement>('.reading-pane.active .reader-scroll')
            ?.focus({ preventScroll: true });
      });
  }
  function canSplit(direction: Direction) {
    const tile = arranged.tiles.find((t) => t.id === activeId);
    return (
      !!tile &&
      !loading &&
      !preparing &&
      (direction === 'left' || direction === 'right' ? tile.width >= 389 : tile.height >= 285)
    );
  }
  function split(direction: Direction, mode: 'duplicate' | 'choose' | 'preview' = 'duplicate') {
    if (!canSplit(direction) || (!note && !pdf)) return;
    const pane = new Pane(nextId++);
    pane.key = activeTab;
    if (viewer) {
      pane.positions.set(activeTab, viewer.position());
      void viewer.action('fit-width');
    }
    panes.set(pane.id, pane);
    tree = divide(tree, activeId, pane.id, direction);
    if (mode === 'preview') {
      // Keep the insertion point in the original editor while the sibling renders.
      void tick().then(() => {
        pane.editor?.setPreview(true, false);
        editor?.focusContent();
      });
    } else {
      focusPane(pane.id, mode === 'duplicate');
      picking = mode === 'choose';
    }
  }
  function selectTab(key: string) {
    // Tabs navigate to visible documents. Only the picker explicitly duplicates one.
    const visible = [...panes.values()].find((p) => p.key === key);
    if (visible) {
      libraryOpen = false;
      focusPane(activeTab === key ? activeId : visible.id, true);
    } else void activateTab(key);
  }
  function closePane(id: number) {
    if (!tiled || loading || preparing) return;
    picking = false;
    if (id === activeId) {
      const tiles = arranged.tiles;
      const index = tiles.findIndex((t) => t.id === id);
      focusPane((tiles[index + 1] ?? tiles[index - 1]).id, true);
    }
    tree = removeTile(tree, id);
    panes.delete(id);
    void trimResources();
  }
  function singlePane() {
    picking = false;
    tree = activeId;
    for (const id of panes.keys()) if (id !== activeId) panes.delete(id);
    void trimResources();
  }
  async function showLibrary() {
    picking = false;
    navigationRequest++;
    stashCurrent();
    void note?.flush();
    libraryOpen = true;
    more = false;
  }

  async function showNote(target: Note) {
    picking = false;
    const request = ++navigationRequest;
    if (!tabs.some((t) => t.key === target.key) && tabs.length >= 40) throw Error('最多保留 40 个标签。');
    NoteEditor ??= (await import('./components/NoteEditor.svelte')).default;
    await workspace?.prepareSwitch();
    if (!target.checked && target.data.diskKey) {
      try {
        await target.refresh();
      } catch (e) {
        target.error = `原件不可用，已恢复草稿。${e}`;
      }
    }
    if (request !== navigationRequest) return;
    stashCurrent();
    generation++;
    searchGeneration++;
    loading = false;
    passwordSubmit = null;
    infoOpen = false;
    sidebar = false;
    more = false;
    searchOpen = false;
    query = '';
    error = '';
    if (!tabs.some((t) => t.key === target.key))
      tabs.push({ key: target.key, name: target.data.name, fingerprint: target.key });
    active.key = target.key;
    libraryOpen = false;
    await tick();
  }
  async function createNote(linked = false) {
    const parent = linked ? (pdf?.fingerprints[0] ?? undefined) : undefined;
    const parentKey = activeTab;
    try {
      const target = await notebook.create(
        parent,
        parent ? `${title.replace(/\.pdf$/i, '')} · 笔记.md` : undefined,
      );
      if (parent) {
        target.data.parentKey = parentKey;
        target.schedule();
      }
      await showNote(target);
    } catch (e) {
      error = errorMessage(e);
    }
  }
  async function insertNote(text: string, from: string, sources: Citation[]) {
    const original = pdf;
    if (original) await createNote(true);
    if (original && note?.data.parent !== original.fingerprints[0]) return;
    if (!editor || !note) return;
    note.data.references = rememberSources(note.data.references ?? [], sources);
    editor.append(original ? `> 来源：${from}\n\n${text}` : text);
  }
  function noteCitation(page: number, name?: string) {
    const data = note?.data;
    const source = name
      ? data?.references?.find((s) => s.name === name)
      : data?.parent
        ? { name: '', documentId: data.parent, documentKey: data.parentKey }
        : undefined;
    return citation(page, source, name);
  }
  async function citation(page: number, item?: Citation, name?: string) {
    try {
      if (name && !item?.documentId) throw Error('没有找到对应的引用文档。');
      if (item?.documentId && item.documentId !== (note?.key ?? pdf?.fingerprints[0])) {
        previousLocation = activeTab;
        await openConversationDocument(item.documentId, item.documentKey);
        await tick();
      }
      if (note) {
        editor?.jump(page, item);
        return;
      }
      goTo(page, true);
      await tick();
      flashArea(page, rotation, item);
    } catch (e) {
      error = errorMessage(e);
    }
  }

  async function activateTab(key: string) {
    picking = false;
    const request = ++navigationRequest;
    if (key === 'library') {
      await showLibrary();
      return;
    }
    if (key.startsWith('note:')) {
      try {
        await notebook.load();
        const target = notebook.notes.get(key);
        if (!target) throw Error('本地没有找到这份笔记。');
        if (navigationRequest === request) await showNote(target);
      } catch (e) {
        error = errorMessage(e);
      }
      return;
    }
    const tab = tabs.find((t) => t.key === key);
    if (!tab) return;
    if (key === activeTab && pdf) {
      libraryOpen = false;
      return;
    }
    await workspace?.prepareSwitch();
    if (request !== navigationRequest) return;
    const cached = resources.get(key);
    if (!cached) {
      try {
        const next = await reopenNative(key);
        if (request !== navigationRequest) {
          await next.close();
          return;
        }
        next.libraryId = tab.libraryId;
        await openDocument(next);
      } catch (reason) {
        if (request === navigationRequest) error = errorMessage(reason);
      }
      return;
    }
    generation++;
    stashCurrent();
    searchGeneration++;
    textCache.clear();
    active.key = key;
    sidebar = tab.sidebar ?? false;
    sidebarTab = tab.sidebarTab ?? 'thumbnails';
    query = cached.query;
    searchOpen = Boolean(query);
    matches = [];
    error = '';
    libraryOpen = false;
    await tick();
  }

  async function closeTab(key = activeTab) {
    if (key === 'library') return;
    if (key === activeTab) await workspace?.prepareSwitch();
    const next = afterClosing(tabs, key);
    const resource = resources.get(key);
    if (resource && workspace?.retains(resource.pdf)) {
      error = '这份文档仍在生成回复，请先停止任务再关闭。';
      return;
    }
    if (loading || preparing) return;
    for (const pane of [...panes.values()]) {
      pane.positions.delete(key);
      if (pane.key !== key) continue;
      if (tiled) closePane(pane.id);
      else {
        viewer?.remember();
        active.key = 'library';
        sidebar = infoOpen = zoomOpen = false;
        textCache.clear();
      }
    }
    resources.delete(key);
    tabs = tabs.filter((t) => t.key !== key);
    if (resource) {
      await resource.task.destroy().catch(() => {});
      await resource.source.close();
    }
    if (activeTab === 'library') {
      libraryOpen = true;
      if (next !== 'library') await activateTab(next);
    }
  }

  async function openConversationDocument(fingerprint: string, key?: string) {
    const tab = tabs.find((t) => t.fingerprint === fingerprint);
    const visible = tab && [...panes.values()].find((p) => p.key === tab.key);
    if (visible) {
      focusPane(visible.id);
      libraryOpen = false;
    } else if (fingerprint.startsWith('note:')) await activateTab(fingerprint);
    else if (tab) await activateTab(tab.key);
    else if (key) await openDocument(await reopenNative(key));
    else throw Error('这段历史未记录原件位置。请先重新打开对应文档。');
    if ((note?.key ?? pdf?.fingerprints[0]) !== fingerprint)
      throw Error('原件内容已变化，历史仍保留；请核对文档后再继续。');
  }

  async function closeDocument() {
    if (preparing) await cancelPreparing();
    if (loading) {
      generation++;
      loading = false;
      passwordSubmit = null;
      const pending = candidate;
      candidate = null;
      await pending?.task.destroy().catch(() => {});
      await pending?.source.close();
    } else await closeTab();
  }

  async function openDocument(next: DocumentSource) {
    picking = false;
    navigationRequest++;
    if (/\.(md|markdown)$/i.test(next.name)) {
      try {
        await showNote(await notebook.open(next));
      } catch (e) {
        error = errorMessage(e);
      }
      return;
    }
    await workspace?.prepareSwitch();
    if (candidate) {
      const previous = candidate;
      candidate = null;
      generation++;
      await previous.task.destroy().catch(() => {});
      await previous.source.close();
    }
    const key = next.key ?? `web:${crypto.randomUUID()}`;
    if (resources.has(key)) {
      await next.close();
      await activateTab(key);
      return;
    }
    if (!tabs.some((t) => t.key === key) && tabs.length >= 40) {
      await next.close();
      throw Error('最多保留 40 个标签，请先关闭一些文档。');
    }
    const token = ++generation;
    let readError: unknown;
    pendingName = next.name;
    loading = true;
    error = '';
    password = '';
    passwordError = false;
    more = false;
    const fail = (reason: unknown) => {
      if (token !== generation) return;
      readError = reason;
      error = errorMessage(reason);
      loading = false;
      passwordSubmit = null;
    };
    let task: PDFDocumentLoadingTask | undefined;
    try {
      const { loadPdf } = await import('./lib/pdf/engine');
      if (token !== generation) return await next.close();
      task = loadPdf(
        next,
        async (submit, reason) => {
          if (token !== generation) return;
          passwordSubmit = submit;
          passwordError = reason === 2;
          await tick();
          passwordInput?.focus();
        },
        fail,
      );
      candidate = { task, source: next };
      const document = await task.promise;
      if (token !== generation) {
        await task.destroy();
        await next.close();
        return;
      }
      const first = await document.getPage(1);
      if (token !== generation) {
        await task.destroy();
        await next.close();
        return;
      }
      const viewport = first.getViewport({ scale: 1 });
      stashCurrent();
      if (tabs.find((t) => t.key === key)?.fingerprint !== document.fingerprints[0])
        for (const pane of panes.values()) pane.positions.delete(key);
      active.key = key;
      libraryOpen = false;
      sidebar = false;
      searchOpen = false;
      query = '';
      textCache.clear();
      searchGeneration++;
      const existing = tabs.find((t) => t.key === key);
      const tab: DocumentTab = {
        ...existing,
        key,
        name: next.name,
        fingerprint: document.fingerprints[0] ?? '',
        libraryId: next.libraryId ?? existing?.libraryId,
      };
      sidebar = existing?.sidebar ?? false;
      sidebarTab = existing?.sidebarTab ?? 'thumbnails';
      tabs = existing ? tabs.map((t) => (t.key === key ? tab : t)) : [...tabs, tab];
      const sizes = Array.from({ length: document.numPages }, () => ({
        width: viewport.width,
        height: viewport.height,
      }));
      resources.set(key, {
        pdf: document,
        task,
        source: next,
        sizes,
        outline: [],
        query: '',
        used: Date.now(),
      });
      loading = false;
      if (candidate?.task === task) candidate = null;
      passwordSubmit = null;
      await tick();
      const tree = await document.getOutline().catch(() => null);
      const flatten = (nodes: OutlineNode[], depth = 0): Outline[] =>
        nodes.flatMap((node) => [
          { title: node.title, dest: node.dest, depth },
          ...flatten(node.items ?? [], depth + 1),
        ]);
      const resource = resources.get(key);
      if (resource?.pdf === document) resources.set(key, { ...resource, outline: flatten(tree ?? []) });
      void trimResources();
    } catch (reason) {
      if (candidate?.task === task) candidate = null;
      if (token === generation) {
        error = errorMessage(readError ?? reason);
        loading = false;
        passwordSubmit = null;
      }
      await task?.destroy().catch(() => {});
      await next.close();
    }
  }

  async function chooseFile() {
    picking = false;
    if (choosing) return;
    navigationRequest++;
    more = false;
    if (!native) {
      input.click();
      return;
    }
    choosing = true;
    const requestId = crypto.randomUUID();
    activeSelection = requestId;
    error = '';
    try {
      const selected = await pickNative(requestId);
      if (activeSelection !== requestId) {
        await selected?.close();
        return;
      }
      clearPreparation(requestId);
      if (selected) await openDocument(selected);
    } catch (reason) {
      if (activeSelection === requestId) {
        clearPreparation(requestId);
        error = errorMessage(reason);
      }
    } finally {
      if (activeSelection === requestId) {
        activeSelection = null;
        choosing = false;
      }
    }
  }

  function clearPreparation(requestId?: string) {
    if (requestId && preparing?.requestId !== requestId) return;
    clearTimeout(preparationTimer);
    preparing = null;
  }

  function preparationChanged(status: Preparation) {
    if (status.requestId.startsWith('metadata:')) return;
    libraryWorkspace?.pauseMetadata();
    if (cancelledRequests.has(status.requestId) || (activeSelection && activeSelection !== status.requestId))
      return;
    const first = preparing?.requestId !== status.requestId;
    preparing = status;
    if (first) {
      clearTimeout(preparationTimer);
      preparationTimer = setTimeout(() => {
        void cancelPreparing();
        error = '等待云端文件超时，请检查网络或先下载文件后重试。';
      }, 125_000);
    }
  }

  async function cancelPreparing() {
    const requestId = preparing?.requestId;
    if (!requestId) return;
    cancelledRequests.add(requestId);
    if (cancelledRequests.size > 100) cancelledRequests.delete(cancelledRequests.values().next().value!);
    if (activeSelection === requestId) {
      activeSelection = null;
      choosing = false;
    }
    clearPreparation();
    try {
      await cancelPreparation(requestId);
    } catch (reason) {
      error = errorMessage(reason);
    }
  }

  function trackToolbar(event: PointerEvent) {
    // Observe the edge without putting a hit target over PDF text or links.
    if (!toolbarZone || libraryOpen || event.buttons || event.pointerType === 'touch') return;
    if (!toolbar && event.clientY < innerHeight - 12) return;
    const zone = toolbarZone.getBoundingClientRect();
    const inside = event.clientX >= zone.left && event.clientX <= zone.right && event.clientY >= zone.top;
    if (!inside) {
      hideToolbar();
      return;
    }
    clearTimeout(hideTimer);
    hideTimer = undefined;
    toolbar = true;
  }

  function hideToolbar() {
    if (!toolbar || hideTimer !== undefined) return;
    hideTimer = setTimeout(() => {
      toolbar = false;
      hideTimer = undefined;
    }, 600);
  }

  async function action(name: string) {
    if (name === 'new-note') {
      await createNote();
      return;
    }
    if (note && !libraryOpen) {
      if (name === 'save-note' || name === 'save-note-as') {
        await note.flush(true, name === 'save-note-as');
        return;
      }
      if (name === 'search') {
        editor?.find();
        return;
      }
      if (name === 'sidebar') {
        sidebar = !sidebar;
        fitPanels('left');
        return;
      }
    }
    if (name === 'library') {
      await showLibrary();
      return;
    }
    if (name === 'focus') {
      const anchor = viewer?.position();
      focusMode = !focusMode;
      await tick();
      viewer?.restoreAnchor(anchor);
      return;
    }
    if (['settings', 'chat', 'quote', 'region'].includes(name)) {
      workspace?.command(name);
      return;
    }
    if (name === 'toggle-theme') {
      theme = theme === 'light' ? 'dark' : 'light';
      return;
    }
    if (name === 'open') {
      await chooseFile();
      return;
    }
    if (name === 'close-document') {
      await closeDocument();
      return;
    }
    if (!pdf) return;
    if (name === 'search') {
      searchOpen = true;
      await tick();
      searchInput?.focus();
      searchInput?.select();
    }
    if (name === 'sidebar') {
      sidebar = !sidebar;
      fitPanels('left');
    }
    if (name === 'find-next') nextMatch(1);
    else await viewer?.action(name);
    more = false;
  }

  function nextMatch(direction: number) {
    if (!matches.length) return;
    matchIndex = (matchIndex + direction + matches.length) % matches.length;
    goTo(matches[matchIndex].page);
  }

  function paneShortcut(event: KeyboardEvent) {
    if (
      event.isComposing ||
      event.defaultPrevented ||
      !(event.ctrlKey || event.metaKey) ||
      !event.altKey ||
      libraryOpen ||
      !(pdf || note) ||
      document.querySelector('dialog[open],:popover-open')
    )
      return;
    const direction = (
      { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<
        string,
        Direction
      >
    )[event.key];
    if (!direction || (!tiled && !event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) split(direction);
    else {
      const id = neighbor(arranged.tiles, activeId, direction);
      if (id !== undefined) focusPane(id, true);
    }
  }
  function keyboard(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      document.querySelector('dialog[open],.message-actions:popover-open,.split-menu:popover-open')
    )
      return;
    if (picking && event.key === 'Escape') {
      picking = false;
      focusPane(activeId, true);
      return;
    }
    // Safari's default Tab behaviour skips buttons. Keep chrome traversal
    // predictable, then let Tab leave normally at either edge.
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && event.target instanceof HTMLElement) {
      const chrome = event.target.closest('.workspace-chrome');
      if (chrome) {
        const buttons = [...chrome.querySelectorAll<HTMLButtonElement>('button:enabled')].filter(
          (b) => b.getClientRects().length,
        );
        const i = buttons.findIndex((b) => b === event.target);
        const next = buttons[i + (event.shiftKey ? -1 : 1)];
        if (i >= 0 && next) {
          keyboardMode = true;
          event.preventDefault();
          next.focus();
          return;
        }
      }
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !document.querySelector('dialog[open]')) {
      if (event.code === 'KeyP' && event.shiftKey && note && !libraryOpen) {
        event.preventDefault();
        editor?.setPreview(!previewing);
        return;
      }
      if (event.code === 'KeyN') {
        event.preventDefault();
        void createNote();
        return;
      }
      if (event.code === 'KeyS' && note && !libraryOpen) {
        event.preventDefault();
        void note.flush(true, event.shiftKey);
        return;
      }
    }
    if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
      event.preventDefault();
      void action('focus');
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'w') {
      event.preventDefault();
      void closeTab();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Tab' && tabs.length) {
      event.preventDefault();
      const index = tabs.findIndex((t) => t.key === activeTab);
      selectTab(tabs[(index + (event.shiftKey ? tabs.length - 1 : 1)) % tabs.length].key);
      return;
    }
    if (libraryOpen) {
      const command = shortcutAction(event);
      if (['open', 'settings', 'toggle-theme', 'library'].includes(command ?? '')) {
        event.preventDefault();
        void action(command!);
      }
      return;
    }
    if (passwordSubmit && event.key === 'Tab') {
      const controls = [
        ...document.querySelectorAll<HTMLElement>('.password-dialog input, .password-dialog button'),
      ];
      const target = event.shiftKey ? controls.at(-1) : controls[0];
      if (
        (event.shiftKey && document.activeElement === controls[0]) ||
        (!event.shiftKey && document.activeElement === controls.at(-1))
      ) {
        event.preventDefault();
        target?.focus();
      }
    }
    keyboardMode = event.key === 'Tab' || keyboardMode;
    if (event.key === 'Escape') {
      more = false;
      if (zoomOpen) {
        zoomOpen = false;
        (document.activeElement as HTMLElement)?.blur();
        return;
      }
      if (passwordSubmit) {
        void closeDocument();
        return;
      }
      if (searchOpen) {
        searchOpen = false;
        query = '';
      } else sidebar = false;
      toolbar = false;
      (document.activeElement as HTMLElement)?.blur();
      return;
    }
    if (!(event.metaKey || event.ctrlKey)) return;
    const target = event.target instanceof Element ? event.target : null;
    const command = shortcutAction(event);
    if (
      target?.closest('.ai-panel, .settings-dialog') &&
      !['chat', 'settings', 'quote', 'region'].includes(command ?? '')
    )
      return;
    if (command) {
      event.preventDefault();
      void action(command);
    }
  }

  $effect(() => {
    applyTheme(theme);
    void setNativeTheme(theme === 'dark').catch((reason) => {
      error = errorMessage(reason);
    });
  });

  $effect(() => {
    const document = pdf;
    const term = query.trim();
    const token = ++searchGeneration;
    matches = [];
    matchIndex = 0;
    searching = Boolean(document && term);
    if (!document || !term) return;
    const timer = setTimeout(() => {
      void (async () => {
        const found: Match[] = [];
        for (let number = 1; number <= document.numPages; number++) {
          if (token !== searchGeneration) return;
          let content = textCache.get(number);
          if (content === undefined) {
            const page = await document.getPage(number);
            const text = await page.getTextContent();
            if (token !== searchGeneration) return;
            content = pageText(text.items);
            // Bound extracted-text cache independently of page canvases.
            if (textCache.size >= 100) textCache.delete(textCache.keys().next().value!);
            textCache.set(number, content);
          }
          const match = findTextMatches(content, term, 1)[0];
          if (match) {
            found.push({
              page: number,
              snippet: content.slice(Math.max(0, match.start - 20), match.end + 45),
            });
            matches = [...found];
            if (found.length === 1) goTo(number);
          }
          if (number % 8 === 0) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        if (token === searchGeneration) searching = false;
      })().catch((reason) => {
        if (token === searchGeneration) {
          searching = false;
          error = errorMessage(reason);
        }
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      searchGeneration++;
    };
  });

  onMount(() => {
    let unsubscribe: (() => void) | undefined;
    let unmounted = false;
    if (native)
      void subscribeNative(
        (file) => {
          clearPreparation();
          void openDocument(file);
        },
        (name) => void action(name),
        (message) => {
          clearPreparation();
          error = message;
        },
        preparationChanged,
        clearPreparation,
        (files) => workspace?.files(files),
        async () => {
          viewer?.remember();
          await Promise.all([workspace?.flush(), ...[...notebook.notes.values()].map((n) => n.beforeQuit())]);
        },
      )
        .then((remove) => {
          if (unmounted) return remove();
          unsubscribe = remove;
          // A file opened by Finder or the CLI takes priority over the last tab.
          // Wait for preparation listeners before requesting another file.
          if (!navigationRequest && !preparing && initialWorkspace.active !== 'library')
            void activateTab(initialWorkspace.active);
        })
        .catch((reason) => {
          error = errorMessage(reason);
        });
    window.addEventListener('pagehide', stashCurrent);
    const preferencesChanged = () =>
      (autoExpand = localStorage.getItem('smartreader-next.auto-expand') === 'true');
    window.addEventListener('workspace-preferences', preferencesChanged);
    const focusChanged = (event?: Event) => {
      document.documentElement.dataset.windowActive = String(
        event?.type === 'blur' ? false : document.hasFocus(),
      );
    };
    focusChanged();
    window.addEventListener('focus', focusChanged);
    window.addEventListener('blur', focusChanged);
    if (!native && initialWorkspace.active.startsWith('note:')) void activateTab(initialWorkspace.active);
    return () => {
      unmounted = true;
      unsubscribe?.();
      clearTimeout(hideTimer);
      clearTimeout(preparationTimer);
      if (preparing) void cancelPreparation(preparing.requestId);
      window.removeEventListener('pagehide', stashCurrent);
      window.removeEventListener('workspace-preferences', preferencesChanged);
      window.removeEventListener('focus', focusChanged);
      window.removeEventListener('blur', focusChanged);
      generation++;
      void candidate?.task.destroy().catch(() => {});
      void candidate?.source.close();
      for (const resource of resources.values()) {
        void resource.task.destroy().catch(() => {});
        void resource.source.close();
      }
    };
  });
</script>

<svelte:window
  bind:innerWidth={windowWidth}
  onkeydowncapture={paneShortcut}
  onkeydown={keyboard}
  onpointerdown={(event) => {
    keyboardMode = false;
    dismissPopover(event);
    if (event.target instanceof HTMLDialogElement) topChromeVisible = false;
  }}
  onpointermove={(event) => {
    trackToolbar(event);
    // Keep the strip open through the transition from the trigger into
    // the toolbar. WebKit may skip :hover on a transparent ancestor.
    if (!event.buttons && event.clientY <= 8) topChromeVisible = true;
    else if (event.clientY > 77) topChromeVisible = false;
  }}
  onpointerout={(event) => {
    if (!event.relatedTarget) {
      topChromeVisible = false;
      hideToolbar();
    }
  }}
  onclick={(event) => {
    if (
      event.detail > 0 &&
      event.target instanceof Element &&
      event.target.closest('.workspace-chrome button')
    )
      topChromeVisible = false;
  }}
/>
{#if libraryOpen && error}<div class="workspace-notice" role="alert">
    {error}<button onclick={() => (error = '')}>关闭</button>
  </div>{/if}

<div
  class="workspace-chrome"
  class:preview-bar={previewBar}
  class:multiple={tabs.length > 1}
  class:in-library={libraryOpen}
  class:with-tabs={tabs.length > 0}
  class:keyboard-mode={keyboardMode}
  class:revealed={topChromeVisible}
  aria-label="窗口工具栏"
>
  <header class="workspace-toolbar" class:native={native && mac} data-tauri-drag-region>
    {#if previewBar}
      <div class="workspace-actions lens" use:glint>
        <button
          aria-label="切换侧边栏"
          title="缩略图与目录 · {shortcut('D', true)}"
          aria-pressed={sidebar}
          onclick={() => action('sidebar')}
        >
          <Icon name="sidebar" />
        </button>
        {#if tabs.length === 1}
          <button aria-label="文档库" title="文档库 · {shortcut('O', true)}" onclick={showLibrary}>
            <Icon name="library" />
          </button>
        {/if}
      </div>
    {/if}
    <div class="window-location" data-tauri-drag-region>
      {#if tiled && !libraryOpen}
        <button
          class="pane-title"
          aria-label="切换当前分屏文档"
          aria-expanded={picking}
          title={`切换当前分屏文档 · ${title}`}
          onclick={() => (picking = !picking)}
        >
          <span>{title}</span><Icon name="down" />
        </button>
      {:else}
        <span data-tauri-drag-region title={libraryOpen ? undefined : title}>
          {libraryOpen ? '文档库' : title}
        </span>
      {/if}
      {#if previewBar && pdf}
        <small data-tauri-drag-region>第 {currentPage} 页，共 {pdf.numPages} 页</small>
        {#if tabs.length === 1 && !tiled}
          <button
            class="close-single"
            aria-label={`关闭标签 ${tabs[0].name}`}
            title="关闭文档 · {shortcut('W')}"
            onclick={() => closeTab()}
          >
            <Icon name="close" />
          </button>
        {/if}
      {/if}
    </div>
    {#if previewBar && pdf}
      <div class="workspace-actions preview-scale lens" use:glint>
        <button aria-label="降低比例" title="缩小 · {shortcut('−')}" onclick={() => action('zoom-out')}>
          <Icon name="zoomOut" />
        </button>
        <button
          class="scale-readout"
          aria-label="切换适应宽度或页面"
          title={zoom === 'width' ? `适应页面 · ${shortcut('9')}` : `适应宽度 · ${shortcut('0')}`}
          onclick={() => action(zoom === 'width' ? 'fit-page' : 'fit-width')}
        >
          {Math.round(currentScale * 100)}%
        </button>
        <button aria-label="提高比例" title="放大 · {shortcut('+')}" onclick={() => action('zoom-in')}>
          <Icon name="zoomIn" />
        </button>
      </div>
      <div class="workspace-actions lens" use:glint>
        <button aria-label="向右旋转页面" title="向右旋转" onclick={() => action('rotate')}>
          <Icon name="rotate" />
        </button>
        <button aria-label="笔记" title="文档笔记" onclick={() => createNote(true)}>
          <Icon name="note" />
        </button>
        <button aria-label="切换资料检查器" aria-pressed={infoOpen} title="文档资料" onclick={inspectInfo}>
          <Icon name="info" />
        </button>
      </div>
    {/if}
    <div class="workspace-actions file-actions lens" use:glint>
      {#if previousLocation}<button
          onclick={async () => {
            const prior = previousLocation!;
            previousLocation = undefined;
            await activateTab(prior);
          }}
        >
          返回出处
        </button>{/if}
      <button
        class="icon-button"
        aria-label="打开文件"
        title="打开 PDF 或 Markdown · {shortcut('O')}"
        onclick={chooseFile}
      >
        <Icon name="open" />
      </button>
      <button aria-label="新建 Markdown" title="新建 Markdown · {shortcut('N')}" onclick={() => createNote()}>
        <Icon name="newDocument" />
      </button>
      <span class="tool-gap"></span>
      <button
        class="icon-button"
        aria-label="切换外观"
        title="切换外观 · {shortcut('L', true)}"
        onclick={() => action('toggle-theme')}
      >
        <Icon name={theme === 'light' ? 'moon' : 'sun'} />
      </button>
      <button
        aria-label="打开设置"
        title="设置 · {shortcut(',')}"
        onclick={() => workspace?.command('settings')}
      >
        <Icon name="settings" />
      </button>
    </div>
    {#if (pdf || note) && !libraryOpen}
      <div class="workspace-actions lens" use:glint>
        {#if note}
          <button
            aria-label={previewing ? '返回编辑' : '预览 Markdown'}
            title={`${previewing ? '返回编辑' : '预览 Markdown'} · ${shortcut('P', true)}`}
            aria-pressed={previewing}
            onclick={() => editor?.setPreview(!previewing)}
          >
            <Icon name={previewing ? 'note' : 'eye'} />
          </button>
        {/if}
        <button aria-label="查找正文" title="查找 · {shortcut('F')}" onclick={() => action('search')}>
          <Icon name="search" />
        </button>
        <button
          aria-label="打开 AI 对话"
          aria-pressed={aiOpen}
          title="AI 对话"
          onclick={() => workspace?.command('chat')}
        >
          <Icon name="chat" />
        </button>
        <SplitMenu
          {tiled}
          split={(dir) => split(dir, 'choose')}
          {canSplit}
          choose={() => (picking = true)}
          preview={note && !previewing ? () => split('right', 'preview') : undefined}
          single={singlePane}
          close={() => closePane(activeId)}
        />
        <button aria-label="专注阅读" title="专注阅读" onclick={() => action('focus')}>
          <Icon name="focus" />
        </button>
      </div>
    {/if}
  </header>
  <nav class="document-tabs" aria-label="工作区标签" class:focus-hidden={focusMode && !libraryOpen}>
    <button
      class="library-tab"
      class:active={libraryOpen}
      aria-current={libraryOpen ? 'page' : undefined}
      onclick={showLibrary}
    >
      <Icon name="library" />文档库
    </button>
    <div class="document-tabs-scroll">
      {#each tabs as tab (tab.key)}<div
          class="document-tab"
          class:active={!libraryOpen && activeTab === tab.key}
        >
          <button
            title={tab.name}
            aria-current={!libraryOpen && activeTab === tab.key ? 'page' : undefined}
            onclick={() => selectTab(tab.key)}
          >
            {tab.name.replace(/\.pdf$/i, '')}
          </button><button
            class="tab-close"
            aria-label={`关闭标签 ${tab.name}`}
            onclick={() => closeTab(tab.key)}
          >
            <Icon name="close" />
          </button>
        </div>{/each}
    </div>
  </nav>
</div>
{#if focusMode && !libraryOpen}<button class="leave-focus" onclick={() => action('focus')}>
    退出专注阅读 {shortcut('\\')}
  </button>{/if}

<div
  class="reading-workspace"
  class:tiled
  class:library-active={libraryOpen}
  class:focus-mode={focusMode && !libraryOpen}
  class:has-left={sidebar && Boolean(pdf || note)}
  class:has-right={inspectorOpen}
  style:--nav-width={`${panels.left}px`}
  style:--chat-width={`${panels.right}px`}
>
  <main
    inert={libraryOpen}
    class:chat-open={inspectorOpen}
    class:dragging
    class:keyboard-mode={keyboardMode}
    ondragover={(event) => {
      if (!native) {
        event.preventDefault();
        dragging = true;
      }
    }}
    ondragleave={(event) => {
      if (!event.relatedTarget) dragging = false;
    }}
    ondrop={(event) => {
      event.preventDefault();
      dragging = false;
      if (!native && event.dataTransfer?.files[0])
        void openDocument(browserSource(event.dataTransfer.files[0]));
    }}
  >
    <input
      class="file-input"
      type="file"
      accept="application/pdf,.pdf,.md,.markdown"
      bind:this={input}
      aria-label="选择 PDF 文件"
      onchange={() => {
        if (input.files?.[0]) void openDocument(browserSource(input.files[0]));
        input.value = '';
      }}
    />
    {#if native && mac && !previewBar}<div
        class="window-drag-zone"
        data-tauri-drag-region
        aria-hidden="true"
      ></div>{/if}

    <div
      class="reading-surface"
      class:with-navigation={tiled && pdf && sidebar}
      bind:clientWidth={surfaceWidth}
      bind:clientHeight={surfaceHeight}
    >
      {#each arranged.tiles as tile (tile.id)}
        {@const pane = panes.get(tile.id)!}
        {@const file = resources.get(pane.key)}
        {@const entry = notebook.notes.get(pane.key)}
        {@const selected = pane.id === activeId}
        <div
          class="reading-pane"
          class:active={selected}
          role="group"
          aria-label={tiled ? `分屏 ${tile.id + 1}` : '文档视图'}
          style:left={tiled ? `${tile.x}px` : undefined}
          style:top={tiled ? `${tile.y}px` : undefined}
          style:width={tiled ? `${tile.width}px` : undefined}
          style:height={tiled ? `${tile.height}px` : undefined}
          onpointerdowncapture={() => focusPane(pane.id)}
          onfocusin={() => focusPane(pane.id)}
        >
          <div class="pane-body">
            {#if file}
              {#key pane.key}
                <PdfViewport
                  bind:this={pane.viewer}
                  pdf={file.pdf}
                  initialSizes={file.sizes}
                  initial={pane.positions.get(pane.key)}
                  {tiled}
                  {theme}
                  {chromeHeight}
                  highlightQuery={selected && searchOpen ? query : ''}
                  onerror={(reason) => (error = errorMessage(reason))}
                />
              {/key}
            {:else if entry && NoteEditor}
              {#key `${entry.key}:${entry.revision}`}
                <NoteEditor
                  bind:this={pane.editor}
                  note={entry}
                  outline={selected && sidebar && !focusMode}
                  otherNotes={[...notebook.notes.values()]}
                  activate={activateTab}
                  save={(as) => void entry.flush(true, as)}
                  toggleOutline={() => {
                    sidebar = !sidebar;
                    fitPanels('left');
                  }}
                  cite={noteCitation}
                />
                {#if selected && sidebar}<PanelDivider
                    side="left"
                    width={panels.left}
                    onresize={(value) => resizePanel('left', value)}
                  />{/if}
              {/key}
            {/if}
          </div>
          {#if tiled && selected && picking && !libraryOpen}
            <PanePicker
              {tabs}
              current={pane.key}
              {chooseFile}
              library={showLibrary}
              create={() => createNote()}
              close={() => closePane(pane.id)}
              select={(key) => {
                picking = false;
                if (key === pane.key) focusPane(pane.id, true);
                else void activateTab(key);
              }}
            />
          {/if}
        </div>
      {/each}
      {#each arranged.dividers as divider}
        <TileDivider {divider} resize={(ratio) => (divider.split.ratio = ratio)} />
      {/each}
    </div>
    {#if !note && !pdf && !loading && !preparing && !error}
      <div class="empty-state">
        <button class="open-document" disabled={choosing} aria-busy={choosing} onclick={chooseFile}>
          {choosing ? '正在选择文件…' : '打开 PDF 或 Markdown'}
        </button>
        <p>拖入文件，或按 <kbd>{shortcut('O')}</kbd></p>
        <button
          class="open-library"
          onclick={() => {
            libraryOpen = true;
          }}
        >
          <Icon name="library" /> 文档库 <span>{shortcut('O', true)}</span>
        </button>
      </div>
    {/if}

    {#if !pdf && !note}
      <button
        class="icon-button empty-theme"
        aria-label={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
        title="浅色／深色模式 · {shortcut('L', true)}"
        onclick={() => action('toggle-theme')}
      >
        <Icon name={theme === 'light' ? 'moon' : 'sun'} />
      </button>
    {/if}

    {#if (loading || preparing) && !passwordSubmit}
      <div class="loading-state" role="status">
        <div class="loading-card">
          <div>
            <span class="loading-dot"></span><span>
              {preparing
                ? preparing.phase === 'downloading'
                  ? '正在下载 iCloud 文件…'
                  : preparing.phase === 'preparing'
                    ? '正在准备文件，云端文件可能需要下载…'
                    : '正在打开文件…'
                : '正在打开'}
            </span>
          </div>
          {#if preparing}<p>文件准备好后会自动打开。</p>
            <button onclick={cancelPreparing}>取消</button>{/if}
        </div>
      </div>
    {/if}

    {#if error}
      <div class="error-notice" role="alert">
        <p>{error}</p>
        <div>
          <button
            onclick={() => {
              error = '';
              if (!pdf) void closeDocument();
            }}
          >
            关闭
          </button><button onclick={chooseFile}>打开其他文件</button>
        </div>
      </div>
    {/if}

    {#if passwordSubmit}
      <div class="dialog-shade">
        <dialog open class="password-dialog" aria-modal="true" aria-labelledby="password-title">
          <form
            onsubmit={(event) => {
              event.preventDefault();
              const submit = passwordSubmit;
              passwordSubmit = null;
              submit?.(password);
              password = '';
            }}
          >
            <h1 id="password-title">这份 PDF 需要密码</h1>
            <p>{passwordError ? '密码不正确，请重试。' : pendingName}</p>
            <input
              type="password"
              aria-label="PDF 密码"
              autocomplete="off"
              bind:value={password}
              bind:this={passwordInput}
              required
            />
            <div class="dialog-actions">
              <button type="button" onclick={closeDocument}>取消</button><button type="submit">打开</button>
            </div>
          </form>
        </dialog>
      </div>
    {/if}

    {#if pdf}
      {#if searchOpen}
        <section class="search-panel" aria-label="查找文档">
          <div class="search-row">
            <Icon name="search" /><input
              bind:this={searchInput}
              bind:value={query}
              placeholder="查找文档"
              aria-label="查找文档"
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  nextMatch(event.shiftKey ? -1 : 1);
                }
              }}
            />
            <span class="search-count" aria-live="polite">
              {query.trim()
                ? searching
                  ? '查找中'
                  : `${matches.length ? matchIndex + 1 : 0} / ${matches.length} 页`
                : ''}
            </span>
            <button
              class="icon-button"
              aria-label="上一个结果"
              onclick={() => nextMatch(-1)}
              disabled={!matches.length}
            >
              <Icon name="up" />
            </button>
            <button
              class="icon-button"
              aria-label="下一个结果"
              onclick={() => nextMatch(1)}
              disabled={!matches.length}
            >
              <Icon name="down" />
            </button>
            <button
              class="icon-button"
              aria-label="关闭查找"
              onclick={() => {
                searchOpen = false;
                query = '';
              }}
            >
              <Icon name="close" />
            </button>
          </div>
          {#if query.trim() && !searching && !matches.length}<p class="search-hint">
              没有找到匹配文字；扫描件需要先经过 OCR。
            </p>{/if}
        </section>
      {/if}

      {#if sidebar}
        <aside class="sidebar" aria-label="页面导航">
          <header>
            <div class="sidebar-tabs" role="tablist" aria-label="导航方式">
              <button
                role="tab"
                id="thumbnails-tab"
                aria-selected={sidebarTab === 'thumbnails'}
                aria-controls="thumbnails-panel"
                onclick={() => {
                  sidebarTab = 'thumbnails';
                }}
              >
                缩略图
              </button><button
                role="tab"
                id="outline-tab"
                aria-selected={sidebarTab === 'outline'}
                aria-controls="outline-panel"
                onclick={() => {
                  sidebarTab = 'outline';
                }}
              >
                目录
              </button>
            </div>
            <button
              class="icon-button"
              aria-label="关闭侧栏"
              onclick={() => {
                sidebar = false;
              }}
            >
              <Icon name="close" />
            </button>
          </header>
          {#if sidebarTab === 'thumbnails'}
            <div
              class="thumbnail-list"
              id="thumbnails-panel"
              role="tabpanel"
              aria-labelledby="thumbnails-tab"
              bind:this={thumbnailRoot}
            >
              {#if thumbnailRoot}{#each resource?.sizes ?? [] as _, index (`${pdf.fingerprints[0]}-thumb-${index}`)}<Thumbnail
                    {pdf}
                    {theme}
                    number={index + 1}
                    {rotation}
                    root={thumbnailRoot}
                    selected={currentPage === index + 1}
                    onselect={() => goTo(index + 1)}
                  />{/each}{/if}
            </div>
          {:else}
            <div class="outline-list" id="outline-panel" role="tabpanel" aria-labelledby="outline-tab">
              {#if outline.length}
                {#each outline as item}<button
                    class="outline-item"
                    style:padding-left={`${12 + item.depth * 12}px`}
                    onclick={() => viewer?.followLink(item.dest)}
                  >
                    {item.title}
                  </button>{/each}
              {:else}
                <p class="sidebar-hint">这份文档没有目录</p>
                {#each resource?.sizes ?? [] as _, index}<button
                    class="outline-item page-list-item"
                    class:current={currentPage === index + 1}
                    onclick={() => goTo(index + 1)}
                  >
                    第 {index + 1} 页
                  </button>{/each}
              {/if}
            </div>
          {/if}
        </aside>
        <PanelDivider side="left" width={panels.left} onresize={(value) => resizePanel('left', value)} />
      {/if}

      <div
        class="toolbar-zone"
        class:visible={toolbar || more || zoomOpen || keyboardMode}
        bind:this={toolbarZone}
      >
        {#if more}
          <div class="more-menu" role="menu" aria-label="阅读选项">
            <button role="menuitem" onclick={() => action('search')}>
              查找文档<span>{shortcut('F')}</span>
            </button>
            <button role="menuitem" onclick={() => action('library')}>
              文档库<span>{shortcut('O', true)}</span>
            </button>
            <button role="menuitem" onclick={() => action('fit-width')}>
              适应宽度<span>{shortcut('0')}</span>
            </button>
            <button role="menuitem" onclick={() => action('fit-page')}>
              适应页面<span>{shortcut('9')}</span>
            </button>
            <button role="menuitem" onclick={() => action('actual-size')}>
              实际大小<span>{shortcut('1')}</span>
            </button>
            <button role="menuitem" onclick={() => action('rotate')}>向右旋转<Icon name="rotate" /></button>
            <div class="menu-divider"></div>
            <button role="menuitem" onclick={() => action('close-document')}>关闭文档</button>
          </div>
        {/if}
        <div class="toolbar lens" use:glint role="toolbar" aria-label="阅读工具">
          <button
            class="icon-button"
            disabled={choosing}
            aria-label="打开 PDF"
            title="打开 PDF · {shortcut('O')}"
            onclick={chooseFile}
          >
            <Icon name="open" />
          </button>
          <button
            class="icon-button"
            aria-label="打开文档库"
            title="文档库 · {shortcut('O', true)}"
            onclick={() => action('library')}
          >
            <Icon name="library" />
          </button>
          <button
            class="icon-button"
            class:active={sidebar}
            aria-label="显示缩略图"
            title="缩略图与目录 · {shortcut('D', true)}"
            aria-pressed={sidebar}
            onclick={() => {
              sidebar = !sidebar;
              fitPanels('left');
            }}
          >
            <Icon name="sidebar" />
          </button>
          <span class="toolbar-divider"></span>
          <label class="page-control">
            <input
              type="number"
              min="1"
              max={pdf.numPages}
              value={currentPage}
              aria-label="页码"
              onchange={(event) => goTo(Number(event.currentTarget.value))}
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  goTo(Number(event.currentTarget.value));
                  event.currentTarget.blur();
                }
              }}
            /><span>/ {pdf.numPages}</span>
          </label>
          <span class="toolbar-divider"></span>
          <button
            class="icon-button"
            aria-label="缩小"
            title="缩小 · {shortcut('−')}"
            onclick={() => action('zoom-out')}
          >
            <Icon name="minus" />
          </button>
          <ZoomControl
            scale={currentScale}
            bind:open={zoomOpen}
            onzoom={(scale) => viewer?.setZoom(scale)}
            onfit={() => {
              void action('fit-width');
            }}
          />
          <button
            class="icon-button"
            aria-label="放大"
            title="放大 · {shortcut('+')}"
            onclick={() => action('zoom-in')}
          >
            <Icon name="plus" />
          </button>
          <span class="toolbar-divider"></span>
          <button
            class="icon-button"
            aria-label={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
            title="浅色／深色模式 · {shortcut('L', true)}"
            onclick={() => action('toggle-theme')}
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} />
          </button>
          {#if view?.canGoBack}<button
              class="icon-button"
              aria-label="返回上次位置"
              onclick={() => viewer?.returnToPosition()}
            >
              <Icon name="back" />
            </button>{/if}
          <button
            class="icon-button"
            class:active={more}
            aria-label="更多选项"
            aria-haspopup="menu"
            aria-expanded={more}
            onclick={() => {
              more = !more;
            }}
          >
            <Icon name="more" />
          </button>
        </div>
      </div>
    {/if}
    {#if dragging}<div class="drop-indicator">松开以打开 PDF 或 Markdown</div>{/if}
  </main>
  <div class="workspace-ai">
    <AiWorkspace
      bind:this={workspace}
      {pdf}
      {rotation}
      documentId={note?.key ?? pdf?.fingerprints[0] ?? ''}
      documentKey={activeTab}
      documentName={note?.data.name ?? title}
      page={note ? note.data.text.slice(0, note.data.cursor).split(/\n\s*\n/).length : currentPage}
      markdown={note?.data.text}
      selection={() => editor?.selection()}
      insert={insertNote}
      preview={note ? (text, item) => editor?.suggest(text, item) : undefined}
      outline={note ? (note.data.text.match(/^#+ .+$/gm) ?? []) : outline.map((o) => o.title)}
      references={() => referenceList(tabs, notebook, (key) => resources.get(key)?.pdf)}
      onpage={citation}
      onopendocument={openConversationDocument}
      ontheme={(next) => {
        theme = next;
      }}
      onvisibility={(visible) => {
        aiOpen = visible;
        if (visible) {
          infoOpen = false;
          fitPanels('right');
        }
      }}
    />
  </div>
  {#if infoOpen}<DocumentInspector
      {pdf}
      name={title}
      size={source?.size ?? 0}
      libraryId={tabs.find((t) => t.key === activeTab)?.libraryId}
      onlibrary={() => void editDocumentInfo()}
    />{/if}
  {#if inspectorOpen}<PanelDivider
      side="right"
      width={panels.right}
      onresize={(value) => resizePanel('right', value)}
    />{/if}
</div>
<div class="library-page" hidden={!libraryOpen}>
  <LibraryWorkspace
    bind:this={libraryWorkspace}
    active={libraryOpen}
    documentId={documentHandle}
    documentName={title}
    onopen={openDocument}
    onclose={() => {
      if (pdf || note) libraryOpen = false;
    }}
    preparation={preparing}
    onCancelPreparation={cancelPreparing}
  />
</div>

<style>
  .open-library {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 26px auto 0;
    border: 0;
    background: none;
    color: var(--muted, #777);
    font:
      12px system-ui,
      sans-serif;
    cursor: pointer;
    padding: 7px 12px;
    border-radius: 6px;
  }
  .open-library:hover {
    background: #8881;
  }
  .open-library span {
    font-size: 10px;
    opacity: 0.6;
    margin-left: 8px;
  }
</style>
