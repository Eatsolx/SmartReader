<script module lang="ts">
  import type { Note } from '../lib/markdown/notes.svelte';
  import { EditorView } from '@codemirror/view';
  const views = new WeakMap<Note, Set<EditorView>>();
</script>

<script lang="ts">
  import { glint } from '../lib/glint';
  import Icon from './Icon.svelte';
  import { onMount, tick } from 'svelte';
  import { EditorState, Transaction } from '@codemirror/state';
  import { keymap, drawSelection, placeholder } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap, undo, redo } from '@codemirror/commands';
  import { markdown } from '@codemirror/lang-markdown';
  import { syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
  import { searchKeymap, openSearchPanel, search } from '@codemirror/search';
  import { previewField, sourceMode, composition } from '../lib/markdown/live';
  import { uid, type Attachment } from '../lib/ai/types';
  import type { Citation } from '../lib/ai/citations';
  import Markdown from './Markdown.svelte';
  import MarkdownActions from './MarkdownActions.svelte';
  import { inlineImage } from '../lib/ai/attachments';

  let {
    note,
    save,
    outline,
    otherNotes,
    activate,
    cite,
    toggleOutline,
  }: {
    note: Note;
    save: (as?: boolean) => void;
    outline: boolean;
    otherNotes: Note[];
    activate: (key: string) => void;
    cite: (page: number, name?: string) => void;
    toggleOutline: () => void;
  } = $props();
  let host: HTMLDivElement,
    view: EditorView,
    dialog = $state<HTMLDialogElement>();
  let proposal = $state<{ selection: Attachment; text: string }>(),
    warning = $state('');
  let imagePicker = $state<HTMLInputElement>(),
    imageError = $state('');
  let preview = $state(false);
  let article = $state<HTMLElement>();

  export function isPreview() {
    return preview;
  }
  export function focusContent() {
    if (preview) article?.focus({ preventScroll: true });
    else view.focus();
  }
  export async function setPreview(enabled: boolean, focus = true) {
    const scroll = view.scrollDOM;
    const fraction = scroll.scrollTop / Math.max(1, scroll.scrollHeight - scroll.clientHeight);
    preview = enabled;
    await tick();
    if (!host?.isConnected) return;
    if (article && enabled) article.scrollTop = fraction * (article.scrollHeight - article.clientHeight);
    if (focus) focusContent();
  }

  // The hot edge belongs to the editor, so a hidden toolbar never becomes
  // the target of a click, a drag selection, or a wheel event.
  function revealTools(shell: HTMLElement) {
    const tools = shell.querySelector<HTMLElement>('.note-tools')!;
    const hide = () => tools.classList.remove('revealed');
    function move(event: PointerEvent) {
      if (event.buttons || event.pointerType === 'touch') return;
      const bounds = tools.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top) {
        hide();
      } else if (event.clientY >= bounds.bottom) {
        tools.classList.add('revealed');
      }
    }
    // Capture before CodeMirror processes the event. A fast move from a
    // just-replaced widget may reach the edge as pointerover first.
    shell.addEventListener('pointermove', move, true);
    shell.addEventListener('pointerover', move, true);
    shell.addEventListener('pointerleave', hide);
    return {
      destroy() {
        shell.removeEventListener('pointermove', move, true);
        shell.removeEventListener('pointerover', move, true);
        shell.removeEventListener('pointerleave', hide);
      },
    };
  }
  async function addImage(file: File) {
    imageError = '';
    const state = view.state;
    try {
      const uri = await inlineImage(file);
      if (view.state.doc !== state.doc || !view.dom.isConnected) throw Error('文档已变化，请重新插入。');
      const alt = file.name.replace(/[\[\]\\\n]/g, ' ');
      const insert = `![${alt}](${uri})\n\n`;
      if (new TextEncoder().encode(data.text + insert).length > 8 * 1024 * 1024)
        throw Error('插图后超过 8 MiB，请先缩小图片。');
      view.dispatch({ ...state.replaceSelection(insert), userEvent: 'input.paste', scrollIntoView: true });
      view.focus();
    } catch (e) {
      imageError = String(e);
    }
  }
  const headings = $derived([...note.data.text.matchAll(/^(#{1,6})\s+(.+)$/gm)]);
  const data = $derived(note.data);
  let location = $state<number>();
  function source(value: boolean) {
    data.source = value;
    for (const other of views.get(note) ?? []) other.dispatch({ effects: sourceMode.of(value) });
    note.schedule();
    view.focus();
  }
  function go(from: number, to = from) {
    if (preview) void setPreview(false);
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    });
    view.focus();
  }
  export async function find() {
    if (preview) await setPreview(false);
    openSearchPanel(view);
  }
  export function selection(): Attachment | undefined {
    if (preview) {
      const range = window.getSelection();
      if (!range || !article?.contains(range.anchorNode) || !article.contains(range.focusNode)) return;
      const text = range.toString().trim().slice(0, 24000);
      if (!text) return;
      return { id: uid(), type: 'text', name: '文档引用 · 预览', text, documentId: note.key };
    }
    const { from, to, empty } = view.state.selection.main;
    if (empty) return;
    const page = data.text.slice(0, from).split(/\n\s*\n/).length;
    return {
      id: uid(),
      type: 'text',
      name: `文档引用 · 第 ${page} 段`,
      text: data.text.slice(from, to),
      documentId: note.key,
      page,
      anchor: { from, to, version: data.version },
    };
  }
  export function jump(n: number, item?: Citation) {
    location = view.state.selection.main.head;
    if (item?.page === n && item.anchor && item.text) {
      const from = item.anchor.version === data.version ? item.anchor.from : data.text.indexOf(item.text);
      if (
        from !== undefined &&
        from >= 0 &&
        data.text.slice(from, from + item.text.length) === item.text &&
        (item.anchor.version === data.version || data.text.lastIndexOf(item.text) === from)
      ) {
        go(from, from + item.text.length);
        return;
      }
    }
    const breaks = [...data.text.matchAll(/\n\s*\n/g)],
      before = breaks[n - 2];
    go(before ? before.index! + before[0].length : 0);
  }
  export function append(text: string) {
    if (preview) void setPreview(false);
    const end = view.state.doc.length;
    const insert = (end ? '\n\n' : '') + text;
    view.dispatch({
      changes: { from: end, insert },
      selection: { anchor: end + insert.length },
      scrollIntoView: true,
      userEvent: 'input',
    });
    view.focus();
  }
  export function suggest(text: string, item: Attachment) {
    proposal = { text, selection: item };
    warning = '';
  }
  $effect(() => {
    if (proposal && dialog) dialog.showModal();
  });
  function apply() {
    if (!proposal) return;
    const { selection: item, text } = proposal;
    const { version, from, to } = item.anchor ?? {};
    if (
      item.documentId !== note.key ||
      version !== data.version ||
      from === undefined ||
      to === undefined ||
      data.text.slice(from, to) !== item.text
    ) {
      warning = '原文已变化，请重新选择后再修改。';
      return;
    }
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent: 'input',
      scrollIntoView: true,
    });
    proposal = undefined;
    view.focus();
  }
  onMount(() => {
    const active = note;
    const siblings = views.get(active) ?? new Set<EditorView>();
    views.set(active, siblings);
    const peer = siblings.values().next().value;
    const state =
      peer?.state ??
      active.state ??
      EditorState.create({
        doc: data.text,
        selection: { anchor: Math.min(data.cursor, data.text.length) },
        extensions: [
          history(),
          drawSelection(),
          markdown(),
          syntaxHighlighting(defaultHighlightStyle),
          EditorView.lineWrapping,
          placeholder('开始写作…'),
          search({ top: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          EditorView.contentAttributes.of({ 'aria-label': 'Markdown 编辑器', spellcheck: 'false' }),
          previewField,
          EditorView.domEventHandlers({
            focus: (_, v) => {
              active.data.cursor = v.state.selection.main.head;
            },
            compositionstart: (_, v) => {
              v.dispatch({ effects: composition.of(true) });
            },
            compositionend: (_, v) => {
              v.dispatch({ effects: composition.of(false) });
            },
            scroll: (_, v) => {
              active.data.scroll = v.scrollDOM.scrollTop;
              active.schedule();
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((t) => t.annotation(Transaction.remote))) {
              active.update(update.state.doc.toString());
              // Map sibling cursors through the edit without recording it in their undo stacks.
              for (const other of siblings) {
                if (other !== update.view)
                  other.dispatch({
                    changes: update.changes,
                    annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
                  });
              }
            }
            if (update.selectionSet) {
              active.data.cursor = update.state.selection.main.head;
              active.schedule();
            }
          }),
        ],
      });
    view = new EditorView({ state, parent: host });
    siblings.add(view);
    // EditorState survives tab switches; the paste target belongs to this view.
    view.dom.addEventListener(
      'paste',
      (e) => {
        const file = e.clipboardData?.files[0];
        if (!file?.type.startsWith('image/')) return;
        e.preventDefault();
        void addImage(file);
      },
      true,
    );
    if (data.source) view.dispatch({ effects: sourceMode.of(true) });
    view.scrollDOM.scrollTop = data.scroll;
    const pane = host.closest('.reading-pane.active');
    if (pane && !pane.querySelector('.pane-picker')) view.focus();
    const revision = active.revision;
    return () => {
      siblings.delete(view);
      if (active.revision === revision && !siblings.size) active.state = view.state;
      view.destroy();
      void active.flush();
    };
  });
</script>

<section class="editor-shell" aria-label="Markdown" use:revealTools>
  {#if outline}
    <nav aria-label="笔记导航">
      <strong>目录</strong>
      {#each headings as h, index}<button
          style:padding-left={`${h[1].length * 10}px`}
          onclick={() => {
            if (article)
              article.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({ block: 'start' });
            else go(h.index!);
          }}
        >
          {h[2]}
        </button>{/each}
      <strong>笔记</strong>
      {#each otherNotes as n}<button class:active={n.key === note.key} onclick={() => activate(n.key)}>
          <Icon name="note" />{n.data.name}
        </button>{/each}
    </nav>
  {/if}
  <MarkdownActions onpage={cite}>
    <div class="editor-host" hidden={preview} bind:this={host}></div>
  </MarkdownActions>
  {#if preview}
    <article class="note-preview" aria-label="Markdown 预览" tabindex="-1" bind:this={article}>
      {#if data.text.trim()}
        <Markdown text={data.text} onpage={cite} />
      {:else}
        <p>空白文档</p>
      {/if}
    </article>
  {/if}
  <div class="note-tools lens" use:glint role="toolbar" aria-label="编辑工具">
    <button aria-label="目录与笔记" title="目录与笔记" aria-pressed={outline} onclick={toggleOutline}>
      <Icon name="sidebar" />
    </button>
    <button onclick={() => setPreview(!preview)}>{preview ? '编辑' : '预览'}</button>
    {#if !preview}
      <button onclick={() => source(!data.source)}>{data.source ? '即时预览' : '源码'}</button>
      <button onclick={find}>查找替换</button>
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="插入笔记图片"
        bind:this={imagePicker}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void addImage(file);
          event.currentTarget.value = '';
        }}
      />
      <button aria-label="图片" title="插入图片" onclick={() => imagePicker?.click()}>
        <Icon name="photo" />
      </button>
      <button title="撤销" onclick={() => undo(view)}><Icon name="undo" /></button><button
        title="重做"
        onclick={() => redo(view)}
      >
        <Icon name="redo" />
      </button>
      {#if location !== undefined}<button
          onclick={() => {
            go(Math.min(location!, data.text.length));
            location = undefined;
          }}
        >
          返回位置
        </button>{/if}
      <button onclick={() => save(false)} disabled={note.saving}>{note.saving ? '保存中…' : '保存'}</button>
      <button onclick={() => save(true)} disabled={note.saving}>另存为…</button>
    {/if}
  </div>
  {#if note.error}<div class="note-error" role="alert">
      {note.error}<button onclick={() => save(true)}>另存为…</button>
    </div>{/if}
  {#if imageError}<div class="note-error" role="alert">
      {imageError}<button onclick={() => (imageError = '')}>关闭</button>
    </div>{/if}
</section>
{#if proposal}<dialog
    class="edit-proposal"
    bind:this={dialog}
    aria-label="预览修改"
    oncancel={() => (proposal = undefined)}
  >
    <h3>替换选中文字</h3>
    <del>{proposal.selection.text}</del><ins><Markdown text={proposal.text} onpage={() => {}} /></ins>
    {#if warning}<p role="alert">{warning}</p>{/if}
    <footer>
      <button onclick={() => (proposal = undefined)}>拒绝</button><button onclick={apply}>接受修改</button>
    </footer>
  </dialog>{/if}

<style>
  .editor-shell {
    position: absolute;
    inset: 0;
    background: var(--surface);
    display: flex;
    color: var(--text);
    user-select: text;
  }
  .editor-host {
    flex: 1;
    min-width: 0;
    height: 100%;
  }
  .note-preview {
    flex: 1;
    min-width: 0;
    overflow: auto;
    overscroll-behavior: contain;
    outline: none;
    font-size: 16px;
    container-type: inline-size;
    background: var(--surface);
    scroll-padding-top: 24px;
  }
  .note-preview :global(.safe-markdown) {
    max-width: 790px;
    margin: auto;
    padding: clamp(24px, 5cqw, 54px) clamp(18px, 6cqw, 68px) 22vh;
    line-height: 1.85;
  }
  .note-preview :global(:is(h1, h2, h3, h4, h5, h6)) {
    line-height: 1.35;
    letter-spacing: -0.015em;
    margin: 1.4em 0 0.5em;
  }
  .note-preview :global(.safe-markdown > div:first-child > :first-child) {
    margin-top: 0;
  }
  .note-preview :global(:is(.message-table table, code)) {
    font-size: 0.9em;
  }
  .note-preview :global(:is(blockquote, li)) {
    white-space: normal;
  }
  .note-preview :global(th) {
    background: var(--well);
  }
  .note-preview > p {
    margin: 20vh auto;
    text-align: center;
    color: var(--muted);
  }
  .editor-host :global(.cm-editor) {
    height: 100%;
    outline: 0;
  }
  .editor-host :global(.cm-scroller) {
    font:
      16px/1.85 system-ui,
      sans-serif;
  }
  .editor-host :global(.cm-content) {
    max-width: 790px;
    margin: 0 auto;
    padding: 76px clamp(25px, 6vw, 76px) 35vh;
    caret-color: var(--mac-accent);
  }
  .editor-host :global(.cm-cursor) {
    border-left-color: var(--text);
  }
  .editor-host :global(.cm-panels) {
    background: var(--workspace-bg);
    color: var(--text);
    padding-top: 12px;
  }
  .editor-host :global(.cm-selectionBackground) {
    background: color-mix(in srgb, var(--mac-accent) 23%, transparent) !important;
  }
  .editor-host :global(.live-block) {
    cursor: text;
    line-height: 1.85;
  }
  .editor-host :global(.live-block > *:first-child) {
    margin-top: 0;
  }
  .editor-host :global(.live-block > *:last-child) {
    margin-bottom: 0;
  }
  .editor-shell nav {
    width: var(--left-panel);
    padding: 8px 10px;
    overflow: auto;
  }
  nav strong {
    display: block;
    color: var(--muted);
    font-size: 11px;
    padding: 15px 9px 6px;
  }
  nav button {
    display: block;
    text-align: left;
    width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  nav button :global(svg) {
    display: inline-block;
    vertical-align: middle;
    margin-right: 7px;
    color: #dca10c;
  }
  nav button.active {
    background: var(--well);
    font-weight: 550;
  }
  .note-tools {
    position: absolute;
    z-index: 4;
    bottom: 15px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-wrap: wrap;
    width: max-content;
    max-width: 96%;
    justify-content: center;
    gap: 3px;
    padding: 5px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s;
  }
  .note-tools:global(.revealed),
  .note-tools:has(:focus-visible) {
    opacity: 1;
    pointer-events: auto;
  }
  @media (prefers-reduced-motion: reduce) {
    .note-tools {
      transition: none;
    }
  }
  button {
    font-size: 12px;
    padding: 6px 9px;
    border-radius: 7px;
  }
  button:hover,
  button.active {
    background: var(--hover);
  }
  .edit-proposal,
  .note-error {
    background: var(--surface);
    color: var(--text);
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: 14px;
  }
  .edit-proposal {
    margin: auto;
    width: min(680px, 85vw);
    max-height: 80vh;
    overflow: auto;
    user-select: text;
  }
  .note-error {
    position: absolute;
    bottom: 80px;
    left: 10%;
    right: 10%;
    z-index: 4;
  }
  del,
  ins {
    white-space: pre-wrap;
    display: block;
    background: #f4444418;
    padding: 12px;
    overflow-wrap: anywhere;
  }
  ins {
    background: #30bb6518;
    text-decoration: none;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    margin-top: 16px;
  }
</style>
