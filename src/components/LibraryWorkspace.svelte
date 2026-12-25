<script lang="ts">
  import { glint } from '../lib/glint';
  import { onMount, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from './Icon.svelte';
  import LibrarySwitcher from './LibrarySwitcher.svelte';
  import * as library from '../lib/library/store';
  import type { LibraryItem, LibraryMetadata, LibrarySnapshot, Version } from '../lib/library/types';
  import type { DocumentSource, Preparation } from '../lib/platform/files';
  import '../library.css';
  import { fileManager } from '../lib/platform/desktop';
  import {
    extractBibliography,
    fillBibliography,
    titleSimilarity,
    networkMetadataEnabled,
    allowNetworkMetadata,
  } from '../lib/library/metadata';
  import type { MetadataCandidate } from '../lib/library/metadata';
  import { directoryTree, folderRows, type Directory } from '../lib/library/folders';
  import {
    metadataJobKey,
    readMetadataJobs,
    saveMetadataJobs,
    needsMetadata,
  } from '../lib/library/metadataQueue';

  let {
    active = true,
    documentId,
    documentName,
    onopen,
    onclose,
    preparation = null,
    onCancelPreparation,
  }: {
    active?: boolean;
    documentId?: number;
    documentName: string;
    onopen: (source: DocumentSource) => Promise<void>;
    onclose: () => void;
    preparation?: Preparation | null;
    onCancelPreparation?: () => Promise<void>;
  } = $props();
  let data = $state<LibrarySnapshot>({ root: null, items: [], collections: [], warnings: [] });
  const sections = [
    ['all', '全部文档', 'library'],
    ['favorites', '已加星标', 'star'],
    ['missing', '原件缺失', 'missing'],
    ['trash', '回收站', 'trash'],
  ] as const;
  let loading = $state(true);
  let syncTimer: ReturnType<typeof setTimeout>;
  let syncPaused = $state(false);
  let generation = 0;
  let mode = $state('all');
  const expanded = new SvelteSet<string>();
  const displayKey = $derived('smartreader-next.library-display.v1:' + JSON.stringify([data.root, mode]));
  let showTitles = $derived.by(() => {
    try {
      return localStorage.getItem(displayKey) === 'metadata';
    } catch {
      return false;
    }
  });
  function setDisplay(metadata: boolean) {
    showTitles = metadata;
    try {
      if (metadata) localStorage.setItem(displayKey, 'metadata');
      else localStorage.removeItem(displayKey);
    } catch {
      error = '无法保存显示方式，当前选择仅临时生效。';
    }
  }
  function displayName({ title, path }: LibraryMetadata) {
    return showTitles ? title : path.slice(path.lastIndexOf('/') + 1);
  }
  let query = $state('');
  let tag = $state('');
  let sort = $state('updated');
  let selected = $state('');
  let checked = $state<string[]>([]);
  let draft = $state<LibraryMetadata | null>(null);
  let tags = $state('');
  let busy = $state('');
  let error = $state('');
  let notice = $state('');
  let importMenu = $state(false);
  let limit = $state(150);
  let collectionName = $state('');
  let addingCollection = $state(false);
  let versions = $state<Version<LibraryMetadata>[] | null>(null);
  let confirm = $state<{ title: string; description: string; action: () => Promise<void> | void } | null>(
    null,
  );
  let navigation = $state<(() => void) | null>(null);
  let confirmationDialog = $state<HTMLDialogElement>();
  let metadataAllowed = $state(networkMetadataEnabled());
  let metadataConsent = $state(false);
  let metadataDialog = $state<HTMLDialogElement>();
  let metadataPending: string[] = [];
  let candidates = $state<Record<string, MetadataCandidate[]>>({});
  let metadataCancelled = $state(false);
  let metadataBusy = $state(''),
    metadataItem = $state(''),
    saving = $state(false),
    saveError = $state('');
  let saveTimer: ReturnType<typeof setTimeout>;
  let saveChain = Promise.resolve();
  let selectionAnchor = '';
  let contextMenu = $state<{ id: string; x: number; y: number } | null>(null);
  let folderParent = $state('');
  const metadataJobs = readMetadataJobs(),
    attempted = new Set<string>();
  let automaticTimer: ReturnType<typeof setTimeout>;
  let autoPaused = false;
  let disposed = false;
  let metadataUndecided = $state(!localStorage.getItem('smartreader-next.metadata-lookup.v1'));
  $effect(() => {
    if (metadataConsent) void tick().then(() => metadataDialog?.showModal());
  });
  $effect(() => {
    if (confirm || navigation) void tick().then(() => confirmationDialog?.showModal());
  });
  const row = $derived(data.items.find((r) => r.id === selected));
  const selectedItems = $derived.by(() => {
    const ids = new Set(checked);
    return data.items.filter((item) => ids.has(item.id));
  });
  const editable = $derived(draft ? { ...draft, tags: parseTags(tags) } : null);
  const dirty = $derived(Boolean(row && editable && JSON.stringify(editable) !== JSON.stringify(row.value)));
  const collections = $derived(data.collections.filter((c) => !c.value.removed));
  const folders = $derived(folderRows(collections));
  const collection = $derived(collections.find((c) => c.id === mode));
  const directories = $derived(directoryTree(data.items));
  const directory = $derived(directories.byPath.get(mode));
  const allTags = $derived(
    [...new Set(data.items.filter((i) => !i.value.trashed).flatMap((i) => i.value.tags))].sort(),
  );
  const label = $derived(
    directory?.path.slice(0, -1) ??
      collection?.value.name ??
      sections.find(([key]) => key === mode)?.[1] ??
      '全部文档',
  );
  const filtered = $derived(
    data.items
      .filter((r) => {
        const v = r.value;
        return (
          (mode === 'trash' ? v.trashed : !v.trashed) &&
          (mode !== 'favorites' || v.favorite) &&
          (mode !== 'missing' || r.missing) &&
          (!directory || (!r.missing && v.path.startsWith(directory.path))) &&
          (!collection || v.collections.includes(collection.id)) &&
          (!tag || v.tags.includes(tag)) &&
          (!query.trim() ||
            [v.title, v.authors, v.year, v.doi, v.path, v.notes, ...v.tags]
              .join('\n')
              .toLocaleLowerCase()
              .includes(query.trim().toLocaleLowerCase()))
        );
      })
      .sort((a, b) =>
        sort === 'title'
          ? displayName(a.value).localeCompare(displayName(b.value))
          : sort === 'year'
            ? b.value.year.localeCompare(a.value.year)
            : b.updated - a.updated,
      ),
  );
  export async function revealItem(id?: string) {
    if (!id) return;
    await flushEdits();
    const item = data.items.find((i) => i.id === id);
    if (item) {
      mode = item.value.trashed ? 'trash' : 'all';
      query = '';
      tag = '';
      setSelection(id);
    }
  }
  export function pauseMetadata() {
    metadataCancelled = true;
    autoPaused = true;
    clearTimeout(automaticTimer);
  }
  $effect(() => {
    if (active) {
      autoPaused = false;
      scheduleMetadata();
    }
  });
  function scheduleMetadata() {
    clearTimeout(automaticTimer);
    if (disposed || autoPaused) return;
    automaticTimer = setTimeout(() => {
      if (disposed || autoPaused || !data.root) return;
      if (busy || metadataBusy || dirty || saving) {
        scheduleMetadata();
        return;
      }
      const ids = data.items
        .filter(
          (i) =>
            needsMetadata(metadataJobs, data.root!, i, metadataAllowed) &&
            !attempted.has(metadataJobKey(data.root!, i) + metadataAllowed),
        )
        .slice(0, 20)
        .map((i) => i.id);
      if (ids.length)
        void retrieve(ids, metadataAllowed).catch((reason) => {
          error = String(reason);
          metadataBusy = '';
          metadataItem = '';
        });
    }, 1800);
  }

  function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value));
  }
  function parseTags(value: string): string[] {
    return [
      ...new Set(
        value
          .split(/[,，\n]/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
  }
  function bytes(value: number): string {
    return value < 1048576 ? `${Math.round(value / 1024)} KB` : `${(value / 1048576).toFixed(1)} MB`;
  }
  function setSelection(next: string) {
    selected = next;
    draft = clone(data.items.find((r) => r.id === next)?.value ?? null);
    tags = draft?.tags.join(', ') ?? '';
    versions = null;
  }
  function navigate(action: () => void) {
    void flushEdits()
      .then(action)
      .catch((reason) => {
        error = String(reason);
        navigation = action;
      });
  }
  $effect(() => {
    const value = editable,
      item = row;
    if (!dirty || !value || !item || saveError) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void save().catch((reason) => {
        saveError = String(reason);
      });
    }, 700);
    return () => clearTimeout(saveTimer);
  });
  async function flushEdits() {
    clearTimeout(saveTimer);
    await saveChain;
    if (dirty) await save();
  }
  function applySnapshot(next: LibrarySnapshot, reset = false) {
    const preserve = dirty || saving;
    data = next;
    if (mode.endsWith('/') && !directory) mode = 'all';
    checked = checked.filter((id) => next.items.some((r) => r.id === id));
    if (selected && (!preserve || reset)) setSelection(selected);
  }
  // Read local metadata only while iCloud works. A final scan discovers
  // new PDFs once every existing identity is known.
  function watchSync(token: number, attempt = 0) {
    if (disposed || token !== generation || !data.pending) return;
    if (attempt >= 8) {
      syncPaused = true;
      return;
    }
    syncTimer = setTimeout(
      async () => {
        const idle = () =>
          !busy && !saving && !dirty && !metadataBusy && !versions && !navigation && !confirm;
        if (disposed || token !== generation) return;
        if (!idle()) return watchSync(token, attempt);
        try {
          let next = await library.snapshot(false);
          if (!next.pending && token === generation && idle()) next = await library.snapshot(true);
          if (disposed || token !== generation) return;
          if (!idle()) return watchSync(token, attempt);
          applySnapshot(next);
          scheduleMetadata();
          watchSync(token, attempt + 1);
        } catch (reason) {
          if (token === generation) {
            syncPaused = true;
            error = String(reason);
          }
        }
      },
      Math.min(1500 * (attempt + 1), 6000),
    );
  }
  async function refresh(scan = true, reset = false, chosen?: LibrarySnapshot) {
    const token = ++generation;
    clearTimeout(syncTimer);
    // A save or metadata job can replace the pending sync timer. If the
    // index just became complete, include discovery in this refresh too.
    let next = chosen ?? (await library.snapshot(scan));
    if (disposed || token !== generation) return;
    const synced = !scan && data.pending && !next.pending;
    if (synced) next = await library.snapshot(true);
    if (disposed || token !== generation) return;
    applySnapshot(next, reset);
    if (scan) {
      syncPaused = false;
      autoPaused = false;
    }
    if (scan || synced) scheduleMetadata();
    if (!syncPaused) watchSync(token);
  }
  function chooseLibrary(recent?: string) {
    navigate(
      () =>
        void run(recent ? '正在切换文档库…' : '正在选择文件夹…', async () => {
          const next = await library.choose(recent);
          if (!next) return;
          metadataCancelled = true;
          setSelection('');
          checked = [];
          selectionAnchor = '';
          limit = 150;
          mode = 'all';
          expanded.clear();
          query = '';
          tag = '';
          candidates = {};
          addingCollection = false;
          await refresh(true, true, next);
        }),
    );
  }
  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    busy = label;
    error = '';
    notice = '';
    importMenu = false;
    try {
      await action();
    } catch (reason) {
      error = String(reason instanceof Error ? reason.message : reason);
    } finally {
      busy = '';
    }
  }
  async function save() {
    if (!row || !editable) return;
    const id = row.id,
      value = clone(editable);
    saving = true;
    saveError = '';
    saveChain = saveChain
      .catch(() => {})
      .then(async () => {
        const item = data.items.find((i) => i.id === id);
        if (!item || JSON.stringify(item.value) === JSON.stringify(value)) return;
        await library.save(id, item.revision, value);
        const latest = await library.snapshot(false);
        const saved = latest.items.find((i) => i.id === id);
        if (saved) data.items = data.items.map((i) => (i.id === id ? saved : i));
      });
    try {
      await saveChain;
    } catch (reason) {
      saveError = String(reason);
      throw reason;
    } finally {
      saving = false;
    }
  }
  function selectItem(item: LibraryItem, event?: MouseEvent) {
    if (event?.currentTarget instanceof HTMLButtonElement) event.currentTarget.focus({ preventScroll: true });
    const rangeStart = event?.shiftKey ? filtered.findIndex((i) => i.id === selectionAnchor) : -1;
    let next = item.id;
    if (rangeStart >= 0) {
      const end = filtered.findIndex((i) => i.id === item.id);
      checked = filtered.slice(Math.min(rangeStart, end), Math.max(rangeStart, end) + 1).map((i) => i.id);
    } else if (event?.metaKey || event?.ctrlKey) {
      const previous = checked.length ? checked : filtered.some((i) => i.id === selected) ? [selected] : [];
      checked = previous.includes(item.id) ? previous.filter((id) => id !== item.id) : [...previous, item.id];
      next = checked.at(-1) ?? '';
      selectionAnchor = next;
    } else {
      checked = [];
      selectionAnchor = item.id;
    }
    navigate(() => setSelection(next));
  }
  function listKey(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) || event.target instanceof HTMLInputElement)
      return;
    event.preventDefault();
    const index = filtered.findIndex((i) => i.id === selected);
    if (event.key === 'Enter') {
      if (row && !row.missing) void open(row);
      return;
    }
    const next =
      filtered[Math.max(0, Math.min(filtered.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (next) selectItem(next);
  }
  function filter(next: string) {
    navigate(() => {
      mode = next;
      selected = '';
      draft = null;
      checked = [];
      selectionAnchor = '';
      limit = 150;
    });
  }
  async function addToFolder(ids: string[], folder: string) {
    if (!collections.some((c) => c.id === folder)) return;
    await flushEdits();
    await run('正在整理文件夹…', async () => {
      for (const id of ids) {
        const item = data.items.find((i) => i.id === id);
        if (item && !item.value.collections.includes(folder))
          await library.save(id, item.revision, {
            ...clone(item.value),
            collections: [...item.value.collections, folder],
          });
      }
      await refresh(false, true);
      notice = '已添加到文件夹';
    });
  }
  async function open(item: LibraryItem) {
    metadataCancelled = true;
    await flushEdits();
    await run('正在准备原件…', async () => {
      const source = await library.open(item.id);
      source.libraryId = item.id;
      await onopen(source);
    });
  }
  async function importFiles(kind: 'pdf' | 'package' | 'current') {
    let addedIds: string[] = [];
    await run('正在导入…', async () => {
      const result =
        kind === 'package'
          ? await library.importPackage()
          : kind === 'current' && documentId !== undefined
            ? await library.importCurrent(documentId)
            : await library.importPdf();
      if (result) {
        const old = new Set(data.items.map((i) => i.id));
        await refresh(true);
        notice = `已导入 ${result.imported} 份${result.duplicates ? `，跳过 ${result.duplicates} 份重复文档` : ''}`;
        const added = data.items.filter((i) => !old.has(i.id));
        if (kind === 'package' && data.root) {
          for (const item of added)
            metadataJobs[metadataJobKey(data.root, item)] = { local: true, online: true };
          saveMetadataJobs(metadataJobs);
        } else addedIds = added.filter((i) => !i.cloudOnly).map((i) => i.id);
        if (addedIds[0]) setSelection(addedIds[0]);
      }
    });
    if (addedIds.length && !metadataBusy)
      void retrieve(addedIds, metadataAllowed).catch((reason) => {
        error = String(reason);
        metadataBusy = '';
        metadataItem = '';
      });
  }
  async function trash(ids: string[], trashed: boolean) {
    await run(trashed ? '正在移入回收站…' : '正在恢复…', async () => {
      for (const id of ids) {
        const item = data.items.find((r) => r.id === id);
        if (item) await library.save(id, item.revision, { ...clone(item.value), trashed });
      }
      await refresh(false, true);
      checked = [];
      notice = trashed ? '已移入回收站' : '已恢复';
    });
  }
  function requestTrash(ids: string[]) {
    confirm = {
      title: '移入文档库回收站？',
      description: `${ids.length} 份文档将移入回收站，PDF 原件保留在原处。`,
      action: () => trash(ids, true),
    };
  }
  function exportDocuments(ids?: string[]) {
    navigate(() => {
      void run('正在导出原件及资料…', async () => {
        const path = await library.exportPackage(ids);
        if (path) notice = ids ? `已导出便携文档库：${path}` : `完整文档库已导出：${path}`;
      });
    });
  }
  async function retrieve(ids: string[], online: boolean) {
    if (metadataBusy) return;
    const root = data.root;
    if (!root) return;
    metadataCancelled = false;
    let found = 0;
    let reviewed = 0;
    const problems: string[] = [];
    for (const id of ids.slice(0, 20)) {
      if (metadataCancelled || data.root !== root) break;
      const item = data.items.find((i) => i.id === id);
      if (!item || item.missing || item.value.trashed || item.conflicts) continue;
      const jobKey = metadataJobKey(root, item);
      attempted.add(jobKey + online);
      let networkDone = false;
      metadataBusy = `正在识别资料 ${++reviewed} / ${Math.min(ids.length, 20)}…`;
      metadataItem = id;
      try {
        const { loadPdf } = await import('../lib/pdf/engine');
        const source = await library.open(id, true);
        const task = loadPdf(
          source,
          () => {
            void task.destroy();
          },
          () => {},
        );
        let local;
        try {
          local = await extractBibliography(await task.promise, source.name);
        } finally {
          await task.destroy();
          await source.close();
        }
        if (metadataCancelled || data.root !== root) break;
        let value = fillBibliography(item.value, local);
        if (online && metadataAllowed) {
          try {
            const options = await library.lookupMetadata({
              title: local.title,
              doi: local.doi || item.value.doi,
              arxiv: local.arxiv,
            });
            if (metadataCancelled || data.root !== root) break;
            candidates[id] = options;
            networkDone = true;
            const match = options.find(
              (c) =>
                titleSimilarity(c.title, local.title) >= 0.88 &&
                (c.exact || titleSimilarity(c.title, local.title) >= 0.95),
            );
            if (match) value = fillBibliography(item.value, { ...local, ...match });
          } catch (e) {
            problems.push(String(e));
          }
        }
        if (JSON.stringify(value) !== JSON.stringify(item.value)) {
          await library.save(id, item.revision, value);
          found++;
        }
        metadataJobs[jobKey] = {
          ...metadataJobs[jobKey],
          local: true,
          ...(networkDone ? { online: true } : {}),
        };
        saveMetadataJobs(metadataJobs);
      } catch (e) {
        problems.push(String(e));
      }
    }
    if (data.root === root) await refresh(false);
    metadataBusy = '';
    metadataItem = '';
    if (data.root !== root) return;
    notice = metadataCancelled ? '已停止识别' : `已识别 ${reviewed} 份，补全 ${found} 份资料`;
    if (problems.length) error = `识别失败：${problems[0]}`;
    scheduleMetadata();
  }
  function requestMetadata(ids: string[], online = true) {
    if (metadataBusy) return;
    navigate(() => {
      if (online && !metadataAllowed) {
        metadataPending = ids;
        metadataConsent = true;
      } else
        void retrieve(ids, online).catch((reason) => {
          error = String(reason);
          metadataBusy = '';
          metadataItem = '';
        });
    });
  }
  async function applyCandidate(candidate: MetadataCandidate) {
    if (!row || !draft) return;
    const replace = () => {
      if (!draft) return;
      draft = {
        ...draft,
        title: candidate.title || draft.title,
        authors: candidate.authors || draft.authors,
        year: candidate.year || draft.year,
        doi: candidate.doi || draft.doi,
      };
      notice = '';
    };
    if (dirty) navigate(replace);
    else replace();
  }
  function dismiss(event: PointerEvent) {
    const el = event.target instanceof Element ? event.target : null;
    if (el && !el.closest('.library-import-wrap')) importMenu = false;
    if (el && !el.closest('.library-context')) contextMenu = null;
  }
  function keyboard(event: KeyboardEvent) {
    if (!active) return;
    if (event.key !== 'Escape') return;
    if (document.querySelector('.library-switcher:popover-open')) return;
    if (metadataConsent) {
      metadataConsent = false;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (confirm) confirm = null;
    else if (navigation) navigation = null;
    else if (contextMenu) contextMenu = null;
    else if (importMenu) importMenu = false;
  }
  onMount(() => {
    const previous = document.activeElement as HTMLElement | null;
    void run('正在读取文档库…', refresh).finally(() => {
      loading = false;
    });
    const preferenceChanged = () => {
      metadataAllowed = networkMetadataEnabled();
      metadataUndecided = !localStorage.getItem('smartreader-next.metadata-lookup.v1');
      autoPaused = false;
      scheduleMetadata();
    };
    window.addEventListener('metadata-preference', preferenceChanged);
    return () => {
      disposed = true;
      metadataCancelled = true;
      clearTimeout(syncTimer);
      clearTimeout(automaticTimer);
      clearTimeout(saveTimer);
      window.removeEventListener('metadata-preference', preferenceChanged);
      void flushEdits().catch(() => {});
      previous?.focus();
    };
  });
</script>

<svelte:window onkeydown={keyboard} onpointerdown={dismiss} />
{#snippet switcher()}
  <LibrarySwitcher
    root={data.root}
    disabled={Boolean(busy)}
    choose={chooseLibrary}
    onerror={(reason) => (error = String(reason))}
  />
{/snippet}
<div class="library-shade">
  <section class="library-workspace" aria-label="文档库">
    <div
      class="library-layout"
      class:unattached={!data.root}
      class:inspecting={Boolean(row && draft) || checked.length > 1}
    >
      {#if data.root}
        <nav class="library-nav" aria-label="文档库分类">
          <div class="library-nav-main">
            {#each sections as [key, title, icon]}
              <button
                class:current={mode === key}
                aria-current={mode === key ? 'page' : undefined}
                onclick={() => filter(key)}
              >
                <Icon name={icon} /><span>{title}</span><small>
                  {data.items.filter((i) =>
                    key === 'trash'
                      ? i.value.trashed
                      : !i.value.trashed &&
                        (key !== 'favorites' || i.value.favorite) &&
                        (key !== 'missing' || i.missing),
                  ).length}
                </small>
              </button>
            {/each}
          </div>
          {#if directories.roots.length}
            <details class="library-directories" open>
              <summary class="library-nav-caption">本地目录</summary>
              {#snippet branches(nodes: Directory[], depth: number)}
                {#each nodes as node (node.path)}
                  {@const open = expanded.has(node.path)}
                  <div class="directory-row" style:--folder-depth={depth}>
                    {#if node.children.length}
                      <button
                        class="directory-toggle"
                        aria-label={`${open ? '折叠' : '展开'} ${node.name}`}
                        aria-expanded={open}
                        onclick={() => (open ? expanded.delete(node.path) : expanded.add(node.path))}
                      >
                        <Icon name="down" />
                      </button>
                    {/if}
                    <button
                      class="directory-name"
                      class:current={mode === node.path}
                      aria-current={mode === node.path ? 'page' : undefined}
                      title={node.path.slice(0, -1)}
                      onclick={() => filter(node.path)}
                    >
                      <Icon name={open ? 'open' : 'folder'} /><span>{node.name}</span><small>
                        {node.count}
                      </small>
                    </button>
                  </div>
                  {#if open}{@render branches(node.children, depth + 1)}{/if}
                {/each}
              {/snippet}
              {@render branches(directories.roots, 0)}
            </details>
          {/if}
          <div class="library-nav-caption">
            <span>我的文件夹</span><button
              aria-label="新建文件夹"
              title="新建文件夹"
              disabled={Boolean(data.pending || busy)}
              onclick={() => {
                addingCollection = !addingCollection;
                folderParent = collection?.id ?? '';
              }}
            >
              <Icon name="plus" />
            </button>
          </div>
          {#if addingCollection}<form
              class="collection-create"
              onsubmit={(e) => {
                e.preventDefault();
                void run('正在新建文件夹…', async () => {
                  await library.collection(collectionName, null, folderParent || null);
                  collectionName = '';
                  addingCollection = false;
                  await refresh(false);
                });
              }}
            >
              <input
                aria-label="文件夹名称"
                bind:value={collectionName}
                placeholder="文件夹名称"
                maxlength="256"
                required
              /><select aria-label="上级文件夹" bind:value={folderParent}>
                <option value="">顶层文件夹</option>{#each folders as { folder: c, depth }}<option
                    value={c.id}
                  >
                    {'　'.repeat(depth)}{c.value.name}
                  </option>{/each}
              </select><button disabled={Boolean(busy)}>创建</button>
            </form>{/if}
          <div class="library-collections">
            {#each folders as { folder: c, depth }}<div style:--folder-depth={depth}>
                <button class:current={mode === c.id} onclick={() => filter(c.id)}>
                  <Icon name="folder" /><span>{c.value.name}</span><small>
                    {data.items.filter((i) => !i.value.trashed && i.value.collections.includes(c.id)).length}
                  </small>
                </button><button
                  class="collection-remove"
                  aria-label={`移除文件夹 ${c.value.name}`}
                  disabled={Boolean(busy || data.pending)}
                  onclick={() => {
                    confirm = {
                      title: `移除“${c.value.name}”？`,
                      description: '文档保留在“全部文档”中，子文件夹移到顶层。',
                      action: () =>
                        run('正在移除文件夹…', async () => {
                          await library.collection(c.value.name, c.id);
                          if (mode === c.id) mode = 'all';
                          await refresh(false);
                        }),
                    };
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>{/each}
          </div>
          {#if allTags.length}
            <div class="library-nav-caption">
              <span>标签</span><button
                class:current={!tag}
                aria-label="清除标签筛选"
                onclick={() => {
                  tag = '';
                }}
              >
                全部
              </button>
            </div>
            <div class="library-tags">
              {#each allTags as t, i}<button
                  class:current={tag === t}
                  onclick={() => {
                    tag = tag === t ? '' : t;
                  }}
                >
                  <i style:--tag-color={['#ff5f57', '#ff9f0a', '#30b85c', '#0a84ff', '#bf5af2'][i % 5]}
                  ></i>{t}
                </button>{/each}
            </div>
          {/if}
          <footer>
            <button
              title={data.root}
              onclick={() => {
                void run(`正在打开${fileManager}…`, () => library.reveal());
              }}
            >
              <Icon name="folder" /><span>{data.root.split(/[\\/]/).at(-1) || data.root}</span>
            </button>
            {@render switcher()}
          </footer>
        </nav>
      {/if}
      <section class="library-content" aria-label="文档列表">
        {#if data.root}
          <div class="library-list-heading">
            <h1 title={label}>{label}{tag ? ` · ${tag}` : ''}</h1>
            <div class="library-search-row">
              <label>
                <Icon name="search" /><input
                  class="library-search"
                  aria-label="搜索文档库"
                  placeholder="搜索"
                  bind:value={query}
                  oninput={() => {
                    limit = 150;
                  }}
                />
              </label>
              <select
                aria-label="文档显示方式"
                title="文档显示方式（按文件夹保存）"
                value={showTitles ? 'metadata' : 'filename'}
                onchange={(event) => setDisplay(event.currentTarget.value === 'metadata')}
              >
                <option value="filename">文件名</option>
                <option value="metadata">标题与作者</option>
              </select>
              <select aria-label="文档排序" bind:value={sort}>
                <option value="updated">最近修改</option>
                <option value="title">{showTitles ? '标题' : '文件名'} A–Z</option>
                <option value="year">年份</option>
              </select>
              <button
                class="metadata-batch"
                aria-label="检索资料"
                disabled={Boolean(busy) || !data.items.length}
                title="检索资料（最多 20 份）"
                onclick={() =>
                  requestMetadata(
                    checked.length
                      ? [...checked]
                      : filtered.filter((i) => !i.missing && !i.value.trashed).map((i) => i.id),
                  )}
              >
                <Icon name="search" />资料
              </button>
            </div>
            <div class="library-main-actions lens" use:glint>
              <button
                disabled={Boolean(busy)}
                aria-label="刷新文档库"
                title="刷新文档库"
                onclick={() =>
                  navigate(() => {
                    void run('正在刷新…', () => refresh());
                  })}
              >
                <Icon name="rotate" />
              </button>
              <div class="library-import-wrap">
                <button
                  disabled={Boolean(data.pending || busy)}
                  aria-expanded={importMenu}
                  onclick={() => {
                    importMenu = !importMenu;
                  }}
                >
                  导入 <Icon name="down" />
                </button>{#if importMenu}<div class="library-import-menu" role="menu">
                    <button role="menuitem" onclick={() => importFiles('pdf')}>导入 PDF 副本…</button><button
                      role="menuitem"
                      onclick={() => importFiles('package')}
                    >
                      导入便携文档库…
                    </button>{#if documentId !== undefined}<button
                        role="menuitem"
                        onclick={() => importFiles('current')}
                      >
                        收录当前文档
                      </button>{/if}
                  </div>{/if}
              </div>
            </div>
          </div>
          {#if data.pending}<div class="sync-status" role="status">
              <Icon name="cloud" />{syncPaused
                ? `还有 ${data.pending} 份资料待下载`
                : `正在同步 ${data.pending} 份 iCloud 资料…`}<button
                disabled={Boolean(busy)}
                onclick={() => navigate(() => void run('正在刷新…', refresh))}
              >
                {syncPaused ? '重试' : '刷新'}
              </button>
            </div>{/if}
          {#if metadataBusy}<div class="metadata-progress" role="status">
              {metadataBusy}<button onclick={pauseMetadata}>停止后续识别</button>
            </div>{/if}
        {/if}
        {#if (busy && !loading) || preparation}<div class="library-feedback" role="status">
            {preparation?.phase === 'downloading'
              ? '正在下载 iCloud 文件…'
              : preparation
                ? '正在准备文件…'
                : busy}{#if preparation && onCancelPreparation}<button
                class="library-cancel-preparation"
                onclick={onCancelPreparation}
              >
                取消文件准备
              </button>{/if}
          </div>{/if}
        {#if error}<div class="library-feedback error" role="alert">
            {error}<button
              onclick={() => {
                error = '';
              }}
            >
              关闭提示
            </button>
          </div>{/if}
        {#if notice}<p class="library-feedback" role="status">{notice}</p>{/if}
        {#each data.warnings as warning}<p class="library-feedback warning" role="alert">{warning}</p>{/each}
        {#if checked.length}
          <div class="library-bulk">
            <span>已选 {checked.length} 份</span>
            {#if folders.length}
              <select
                aria-label="添加到文件夹"
                value=""
                disabled={Boolean(busy || data.pending)}
                onchange={(event) => {
                  const id = event.currentTarget.value;
                  event.currentTarget.value = '';
                  void addToFolder([...checked], id);
                }}
              >
                <option value="" disabled>添加到文件夹…</option>
                {#each folders as { folder: c, depth }}<option value={c.id}>
                    {'　'.repeat(depth)}{c.value.name}
                  </option>{/each}
              </select>
            {/if}
            <button disabled={Boolean(busy || data.pending)} onclick={() => exportDocuments([...checked])}>
              导出所选…
            </button>
            <button
              disabled={Boolean(busy)}
              onclick={() =>
                navigate(() => {
                  if (mode === 'trash') void trash(checked, false);
                  else requestTrash(checked);
                })}
            >
              {mode === 'trash' ? '恢复所选' : '移入回收站'}
            </button>
            <button
              onclick={() => {
                checked = [];
              }}
            >
              取消选择
            </button>
          </div>
        {/if}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="library-table-scroll" role="group" aria-label="文档选择" onkeydown={listKey}>
          {#if loading}
            <div class="library-welcome" role="status"><progress aria-label="正在读取文档库"></progress></div>
          {:else if !data.root}
            <div class="library-welcome">
              <div class="mac-folder" aria-hidden="true"></div>
              <h2>文档库</h2>
              {#if library.supported}{@render switcher()}{:else}<p>
                  请在桌面客户端中选择文件夹
                </p>{/if}{#if documentName}<button onclick={onclose}> 返回文档 </button>{/if}
            </div>
          {:else if !filtered.length}
            <div class="library-welcome">
              <Icon
                name={query || tag
                  ? 'search'
                  : mode === 'trash'
                    ? 'trash'
                    : data.pending
                      ? 'cloud'
                      : 'folder'}
              />
              <h2>
                {query || tag
                  ? '没有匹配的文档'
                  : mode === 'trash'
                    ? '回收站为空'
                    : data.pending
                      ? '等待 iCloud 同步'
                      : '暂无文档'}
              </h2>
              {#if documentId !== undefined && mode === 'all' && !data.pending}<button
                  disabled={Boolean(busy)}
                  onclick={() => importFiles('current')}
                >
                  收录“{documentName}”
                </button>{/if}
            </div>
          {:else}
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="选择当前筛选的全部文档"
                      checked={filtered.every((r) => checked.includes(r.id))}
                      onchange={(e) => {
                        checked = e.currentTarget.checked ? filtered.map((r) => r.id) : [];
                      }}
                    />
                  </th><th>{showTitles ? '文档' : '文件名'}</th><th class="library-year">年份</th><th>
                    状态
                  </th>
                </tr>
              </thead><tbody>
                {#each filtered.slice(0, limit) as item (item.id)}
                  {@const marked = checked.includes(item.id)}
                  {@const name = displayName(item.value)}
                  <tr
                    class:selected={checked.length ? marked : selected === item.id}
                    class:missing={item.missing}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择 ${name}`}
                        checked={marked}
                        onchange={(e) => {
                          checked = e.currentTarget.checked
                            ? [...checked, item.id]
                            : checked.filter((id) => id !== item.id);
                        }}
                      />
                    </td>
                    <td>
                      <button
                        class="library-document"
                        aria-label={`查看资料 ${name}`}
                        title={item.value.path}
                        onclick={(event) => selectItem(item, event)}
                        oncontextmenu={(event) => {
                          event.preventDefault();
                          contextMenu = {
                            id: item.id,
                            x: Math.min(event.clientX, window.innerWidth - 210),
                            y: Math.min(event.clientY, window.innerHeight - 190),
                          };
                        }}
                        ondblclick={() => {
                          if (!item.missing && !busy)
                            navigate(() => {
                              void open(item);
                            });
                        }}
                      >
                        <strong>{item.value.favorite ? '★ ' : ''}{name}</strong>
                        {#if showTitles}<span>{item.value.authors || item.value.path}</span>{/if}
                      </button>
                    </td>
                    <td class="library-year">{item.value.year || '—'}</td>
                    <td>
                      <span class="library-status" class:warning={item.missing || item.conflicts}>
                        {item.missing
                          ? '原件缺失'
                          : item.conflicts
                            ? '同步冲突'
                            : item.value.status === 'done'
                              ? '已读'
                              : item.value.status === 'reading'
                                ? '在读'
                                : '未读'}
                        {#if item.cloudOnly && !item.conflicts}
                          <span role="img" aria-label="原件在 iCloud 中" title="打开时下载 PDF">
                            <Icon name="cloud" />
                          </span>
                        {/if}
                      </span>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if filtered.length > limit}<button
                class="library-load-more"
                onclick={() => {
                  limit += 150;
                }}
              >
                显示更多（还有 {filtered.length - limit} 份）
              </button>{/if}
          {/if}
        </div>
        {#if data.root}<footer class="library-list-footer">
            <span>
              {filtered.length} 份文档
            </span>{#if metadataUndecided && data.items.some((i) => !i.value.trashed)}<button
                onclick={() => {
                  metadataPending = [];
                  metadataConsent = true;
                }}
              >
                启用自动检索
              </button>{/if}<button
              disabled={!data.items.length || Boolean(busy || data.pending)}
              title="包含回收站中的文档"
              onclick={() => exportDocuments()}
            >
              导出完整文档库…
            </button>
          </footer>{/if}
      </section>
      {#if checked.length > 1}
        <aside class="library-detail library-multiple" aria-label="批量文档操作">
          <header>
            <span>
              {selectedItems.length} 份文档 · {bytes(selectedItems.reduce((sum, item) => sum + item.size, 0))}
            </span>
            <button class="icon-button" aria-label="取消多选" title="取消多选" onclick={() => (checked = [])}>
              <Icon name="close" />
            </button>
          </header>
          <ul>
            {#each selectedItems.slice(0, 50) as item (item.id)}
              <li>
                <span>{displayName(item.value)}</span><small>
                  {item.missing ? '原件缺失' : bytes(item.size)}
                </small>
              </li>
            {/each}
            {#if selectedItems.length > 50}<li>还有 {selectedItems.length - 50} 份</li>{/if}
          </ul>
        </aside>
      {:else if row && draft}
        <aside class="library-detail" aria-label="文档资料">
          <header>
            <span>
              文档资料 · {saveError
                ? '保存失败，草稿已保留'
                : saving
                  ? '正在保存'
                  : dirty
                    ? '等待保存'
                    : '已保存'}
            </span><button
              class="icon-button"
              aria-label="关闭文档资料"
              onclick={() => navigate(() => setSelection(''))}
            >
              <Icon name="close" />
            </button>
          </header>
          {#if saveError}<p class="library-feedback error" role="alert">
              {saveError}<button
                onclick={() => {
                  saveError = '';
                  void save().catch(() => {});
                }}
              >
                重试保存
              </button>
            </p>{/if}
          <div class="library-detail-actions">
            <button
              class="primary"
              disabled={row.missing || Boolean(busy)}
              onclick={() =>
                navigate(() => {
                  void open(row!);
                })}
            >
              打开阅读
            </button><button
              disabled={row.missing || Boolean(busy)}
              onclick={() => {
                void run(`正在打开${fileManager}…`, () => library.reveal(selected));
              }}
            >
              {fileManager} ↗
            </button>
          </div>
          <section class="metadata-retrieval">
            <div>
              <button
                disabled={row.missing || Boolean(busy || metadataBusy)}
                onclick={() => requestMetadata([selected])}
              >
                检索元数据
              </button>
              <button
                disabled={row.missing || Boolean(busy || metadataBusy)}
                onclick={() => requestMetadata([selected], false)}
              >
                仅本地
              </button>
            </div>
            <label>
              <input
                type="checkbox"
                checked={metadataAllowed}
                onchange={(e) => {
                  if (e.currentTarget.checked) {
                    metadataPending = [];
                    metadataConsent = true;
                  } else {
                    allowNetworkMetadata(false);
                    metadataAllowed = false;
                  }
                }}
              />自动联网补全
            </label>
          </section>
          {#if candidates[selected]?.length}<div class="metadata-candidates" aria-label="检索结果">
              {#each candidates[selected] as candidate}<article>
                  <small>{candidate.source} · {candidate.exact ? '标识符匹配' : '标题候选'}</small><strong>
                    {candidate.title}
                  </strong>
                  <p>{candidate.authors} {candidate.year}</p>
                  <small>{candidate.doi}</small><button
                    disabled={Boolean(busy)}
                    onclick={() => applyCandidate(candidate)}
                  >
                    采用此资料…
                  </button>
                </article>{/each}
            </div>{/if}
          {#if row.missing}<div class="library-missing">
              <p>找不到 PDF 原件。</p>
              <button
                disabled={Boolean(busy)}
                onclick={() => {
                  void run('正在重新定位…', async () => {
                    if (await library.relink(selected)) await refresh(false, true);
                  });
                }}
              >
                重新定位原件…
              </button>
            </div>{/if}
          <form
            class="library-metadata"
            onsubmit={(e) => {
              e.preventDefault();
              void run('正在保存资料…', save);
            }}
          >
            <fieldset disabled={Boolean(busy) || metadataItem === selected} style="display:contents">
              <label>
                标题<input aria-label="文档标题" required maxlength="2048" bind:value={draft.title} />
              </label>
              <label>
                作者<input
                  aria-label="文档作者"
                  maxlength="8192"
                  placeholder="多位作者以分号分隔"
                  bind:value={draft.authors}
                />
              </label>
              <div class="library-metadata-pair">
                <label>
                  年份<input aria-label="文档年份" maxlength="32" bind:value={draft.year} />
                </label><label>
                  阅读状态<select aria-label="阅读状态" bind:value={draft.status}>
                    <option value="unread">未读</option><option value="reading">在读</option><option
                      value="done"
                    >
                      已读
                    </option>
                  </select>
                </label>
              </div>
              <label>
                DOI<input aria-label="文档 DOI" maxlength="2048" placeholder="10.…" bind:value={draft.doi} />
              </label>
              <label>标签<input aria-label="文档标签" placeholder="以逗号分隔" bind:value={tags} /></label>
              <label class="library-check">
                <input type="checkbox" bind:checked={draft.favorite} />加星标
              </label>
              {#if folders.length}<fieldset>
                  <legend>所属文件夹</legend>{#each folders as { folder: c, depth }}<label
                      class="library-check"
                      style:padding-left={`${depth * 10}px`}
                    >
                      <input
                        type="checkbox"
                        checked={draft.collections.includes(c.id)}
                        onchange={(e) => {
                          if (draft)
                            draft.collections = e.currentTarget.checked
                              ? [...draft.collections, c.id]
                              : draft.collections.filter((id) => id !== c.id);
                        }}
                      />{c.value.name}
                    </label>{/each}
                </fieldset>{/if}
              <label>
                笔记<textarea aria-label="文档笔记" rows="5" maxlength="262144" bind:value={draft.notes}
                ></textarea>
              </label>
              <button class="primary library-save" disabled={!dirty || Boolean(busy) || row.conflicts > 0}>
                保存资料
              </button>
            </fieldset>
          </form>
          <div class="library-file-info">
            <span>{row.value.path}</span><small>
              {row.missing ? '原件不可访问' : bytes(row.size)} · {new Date(row.updated).toLocaleString()}
            </small>
          </div>
          <div class="library-detail-tools">
            <button
              disabled={Boolean(busy)}
              onclick={() => {
                void run('正在读取历史版本…', async () => {
                  versions = versions ? null : await library.history(selected);
                });
              }}
            >
              {versions ? '收起历史版本' : `历史版本${row.conflicts ? ' · 解决同步冲突' : ''}`}
            </button><button
              disabled={Boolean(busy)}
              onclick={() =>
                row?.value.trashed ? trash([selected], false) : navigate(() => requestTrash([selected]))}
            >
              {row.value.trashed ? '从回收站恢复' : '移入库回收站'}
            </button>
          </div>
          {#if versions}<div class="library-version-list">
              {#each versions as version}<article>
                  <strong>{version.value.title}</strong><small>
                    {new Date(version.updated).toLocaleString()} · {version.revision.slice(0, 8)}
                  </small>
                  <p>{version.value.notes.slice(0, 150) || '无笔记'}</p>
                  <button
                    disabled={Boolean(busy)}
                    onclick={() => {
                      confirm = {
                        title: '恢复此版本？',
                        description: '此版本将替换当前资料。历史版本和 PDF 原件都会保留。',
                        action: () =>
                          run('正在恢复资料版本…', async () => {
                            await library.restore(selected, version.revision);
                            await refresh(false, true);
                          }),
                      };
                    }}
                  >
                    恢复此版本
                  </button>
                </article>{/each}
            </div>{/if}
        </aside>
      {/if}
    </div>
  </section>
  {#if metadataConsent}<dialog
      class="ai-consent metadata-consent"
      bind:this={metadataDialog}
      aria-label="允许元数据检索"
      oncancel={() => (metadataConsent = false)}
    >
      <h3>自动补全文献资料？</h3>
      <p>将论文标题、DOI 或 arXiv 编号发送给 Crossref 和 arXiv，自动补全库中论文的空白字段。</p>
      <div>
        <button
          onclick={() => {
            metadataConsent = false;
            allowNetworkMetadata(false);
          }}
        >
          暂不联网
        </button><button
          onclick={() => {
            allowNetworkMetadata(true);
            metadataAllowed = true;
            metadataConsent = false;
            if (metadataPending.length)
              void retrieve(metadataPending, true).catch((reason) => {
                error = String(reason);
                metadataBusy = '';
                metadataItem = '';
              });
          }}
        >
          允许并继续
        </button>
      </div>
    </dialog>{/if}
  {#if contextMenu}{@const target = data.items.find((i) => i.id === contextMenu?.id)}{#if target}<div
        class="library-context"
        role="menu"
        aria-label="文档操作"
        style:left={`${contextMenu.x}px`}
        style:top={`${contextMenu.y}px`}
      >
        <button
          role="menuitem"
          disabled={target.missing}
          onclick={() => {
            contextMenu = null;
            void open(target);
          }}
        >
          打开阅读
        </button><button
          role="menuitem"
          onclick={() => {
            contextMenu = null;
            void run(`正在打开${fileManager}…`, () => library.reveal(target.id));
          }}
        >
          在{fileManager}中显示
        </button><button
          role="menuitem"
          onclick={() => {
            contextMenu = null;
            navigate(() => {
              setSelection(target.id);
              if (draft) draft.favorite = !draft.favorite;
            });
          }}
        >
          {target.value.favorite ? '取消星标' : '加星标'}
        </button>{#if collection}<button
            role="menuitem"
            onclick={() => {
              contextMenu = null;
              navigate(() => {
                setSelection(target.id);
                if (draft) draft.collections = draft.collections.filter((id) => id !== mode);
              });
            }}
          >
            从此集合移除
          </button>{/if}<button
          role="menuitem"
          onclick={() => {
            contextMenu = null;
            navigate(() =>
              target.value.trashed ? void trash([target.id], false) : requestTrash([target.id]),
            );
          }}
        >
          {target.value.trashed ? '从回收站恢复' : '移入库回收站'}
        </button>
      </div>{/if}{/if}
  {#if confirm || navigation}<div class="library-confirm-shade">
      <dialog
        bind:this={confirmationDialog}
        class="library-confirm"
        aria-modal="true"
        aria-label={navigation ? '未保存资料' : confirm?.title}
        oncancel={() => {
          confirm = null;
          navigation = null;
        }}
      >
        <h2>{navigation ? '资料还没有保存' : confirm?.title}</h2>
        <p>{navigation ? '保存当前修改，还是放弃修改继续？' : confirm?.description}</p>
        <div>
          <button
            disabled={Boolean(busy)}
            onclick={() => {
              confirm = null;
              navigation = null;
            }}
          >
            取消
          </button>{#if navigation}<button
              disabled={Boolean(busy)}
              onclick={() => {
                const action = navigation;
                navigation = null;
                draft = row ? clone(row.value) : null;
                tags = draft?.tags.join(', ') ?? '';
                action?.();
              }}
            >
              放弃修改
            </button><button
              class="primary"
              disabled={Boolean(busy)}
              onclick={() => {
                const action = navigation;
                void run('正在保存资料…', async () => {
                  await save();
                  navigation = null;
                  action?.();
                });
              }}
            >
              保存并继续
            </button>{:else}<button
              class="primary"
              onclick={() => {
                const action = confirm?.action;
                confirm = null;
                void action?.();
              }}
            >
              确认
            </button>{/if}
        </div>
      </dialog>
    </div>{/if}
</div>
