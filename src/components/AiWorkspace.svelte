<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { PDFDocumentProxy } from 'pdfjs-dist';
  import Settings from './Settings.svelte';
  import Composer from './Composer.svelte';
  import { mac, shortcut } from '../lib/platform/desktop';
  import SelectionTools from './SelectionTools.svelte';
  import Translation from './Translation.svelte';
  import SessionPicker from './SessionPicker.svelte';
  import { downloadText, native } from '../lib/platform/files';
  import { Sessions } from '../lib/ai/sessions.svelte';
  import { SessionRunner } from '../lib/ai/runner';
  import { MessageScroll } from '../lib/ai/messageScroll';
  import {
    defaultPreferences,
    type Attachment,
    type Provider,
    type Preferences,
    type Conversation,
  } from '../lib/ai/types';
  import {
    branchFamily,
    conversationMarkdown,
    conversationPackage,
    forkConversation,
    importConversations,
    isBlankConversation,
  } from '../lib/ai/conversations';
  import { discover, editRemote, forkRemote } from '../lib/ai/opencode';
  import { sourceFor, type Citation } from '../lib/ai/citations';
  import * as store from '../lib/ai/store';
  import type { Theme } from '../lib/state/theme';
  import Icon from './Icon.svelte';

  let {
    pdf,
    documentId,
    documentKey,
    documentName,
    page,
    onpage,
    ontheme,
    onvisibility,
    onopendocument,
    outline = [],
    rotation = 0,
    markdown,
    selection = () => undefined,
    references = async () => [],
    insert,
    preview,
  }: {
    pdf: PDFDocumentProxy | null;
    documentId: string;
    documentKey: string;
    documentName: string;
    page: number;
    onpage: (p: number, a?: Citation, name?: string) => void;
    ontheme: (t: Theme) => void;
    onvisibility: (visible: boolean) => void;
    onopendocument: (id: string, key?: string) => Promise<void>;
    outline?: string[];
    rotation?: number;
    markdown?: string;
    selection?: () => Attachment | undefined;
    references?: () => Promise<{ name: string; load: () => Promise<Attachment> }[]>;
    insert?: (text: string, source: string, sources: Citation[]) => void;
    preview?: (text: string, a: Attachment) => void;
  } = $props();
  const sessions = new Sessions();
  const current = $derived(sessions.current);
  let ready = $state(false),
    open = $state(false),
    settings = $state(false),
    history = $state(false),
    menu = $state(false);
  let renaming = $state(false),
    title = $state(''),
    notice = $state(''),
    offline = $state(''),
    version = $state('');
  let preferences = $state<Preferences>({ ...defaultPreferences });
  let providers = $state<Provider[]>([]),
    models = $state<Provider[]>([]);
  let pending = $state<(() => Promise<void>) | null>(null),
    deleting = $state<Conversation | null>(null);
  let composer = $state<Composer>(),
    selectionTools: SelectionTools,
    importFile: HTMLInputElement;
  let messages = $state<HTMLDivElement>(),
    consentDialog = $state<HTMLDialogElement>(),
    deleteDialog = $state<HTMLDialogElement>();
  const available = $derived([...(current.remote ? [] : providers), ...models]);
  const selectedProvider = $derived(current.providerId || preferences.selectedProvider);
  const provider = $derived(
    available.find((p) => p.id === selectedProvider) ??
      (current.remote || selectedProvider.startsWith('oc:') ? undefined : available[0]),
  );
  const context = $derived(current.context ?? preferences.autoContext);
  let ChatMessage = $state.raw<typeof import('./ChatMessage.svelte').default>();
  $effect(() => {
    if (!open || ChatMessage) return;
    void import('./ChatMessage.svelte').then((module) => (ChatMessage = module.default));
  });
  let messageScroll: MessageScroll | undefined;
  const runner = new SessionRunner({
    save: (c) => sessions.save(c),
    error: (c, e) => sessions.report(c, e),
    progress(c) {
      if (c.id !== current.id || !open) {
        c.unread = true;
        return;
      }
      // WebKit can update scrollTop before dispatching scroll. Check against
      // the old bottom before Svelte renders the next chunk and moves it.
      if (c.scroll !== undefined) messageScroll?.scroll();
      if (c.scroll === undefined)
        void tick().then(() => {
          if (c.id === current.id && open) messageScroll?.follow();
        });
    },
  });
  const busy = $derived(runner.jobs.has(current.id));
  const starters = $derived(
    current.mode === 'agent'
      ? ([
          ['search', '核对主要结论', '请核对文中的主要结论，逐条列出原文证据和出处。'],
          ['sidebar', '梳理论证过程', '请梳理论证过程，标出每一步依赖的前提和原文位置。'],
          ['document', '找出研究局限', '请找出文中提到的局限和仍未解决的问题，附上原文出处。'],
        ] as const)
      : ([
          ['document', '概括全文', '请概括这份文档的核心问题、方法和主要结论。'],
          [
            'focus',
            markdown === undefined ? '解释当前页' : '解释当前段落',
            `请用通俗的语言解释第 ${page} ${markdown === undefined ? '页' : '段'}的内容。`,
          ],
          ['note', '整理阅读笔记', '请整理一份阅读笔记，列出关键概念和需要进一步思考的问题。'],
        ] as const),
  );
  const disconnected = $derived(
    !busy &&
      !!current.remote &&
      (!!current.pendingCompact || current.messages.at(-1)?.status === 'streaming'),
  );
  const parent = $derived(sessions.items.find((c) => c.id === current.parentId));
  const family = $derived(branchFamily(sessions.items, current));
  const questions = $derived.by(() => {
    let last: Conversation['messages'][number] | undefined;
    return current.messages.map((m) => {
      if (m.role === 'user') last = m;
      return last;
    });
  });
  const mismatch = $derived(current.documentId !== documentId);
  const error = $derived(sessions.errors.get(current.id));

  function attempt(work: () => Promise<unknown>) {
    const c = current;
    sessions.errors.delete(c.id);
    void work().catch((e) => sessions.report(c, e));
  }
  function dismiss() {
    menu = false;
    history = false;
    renaming = false;
    composer?.dismiss();
  }
  function visible(value: boolean) {
    open = value;
    onvisibility(value);
    dismiss();
    if (value) {
      current.unread = false;
      void tick().then(() => composer?.focus());
    } else
      document
        .querySelector<HTMLElement>(
          '.reading-pane.active :is(.reader-scroll, .note-preview, .editor-host:not([hidden]) .cm-content)',
        )
        ?.focus({ preventScroll: true });
  }
  function restore(fresh = false) {
    dismiss();
    notice = '';
    sessions.restore(documentId, documentName, preferences.selectedProvider, fresh);
    current.documentKey = documentKey;
  }
  export function retains(doc: PDFDocumentProxy) {
    return runner.retains(doc);
  }
  export async function prepareSwitch() {
    if (ready) await sessions.save(current);
  }
  export async function flush() {
    if (ready) await sessions.flush();
  }
  export function command(name: string) {
    switch (name) {
      case 'settings':
        settings = true;
        break;
      case 'chat':
        visible(!open);
        break;
      case 'hide':
        visible(false);
        break;
      case 'region':
        selectionTools.begin();
        break;
      case 'quote':
        selectionTools.attach();
        break;
    }
  }
  export function files(batch: Promise<File[]>) {
    void composer?.files(batch);
  }
  $effect(() => {
    if (ready) {
      void documentId;
      untrack(() => restore());
    }
  });
  $effect(() => {
    const node = messages,
      session = current;
    // Restore the offset only once the lazy Markdown renderer has populated the list.
    if (!node || !ChatMessage) return;
    messageScroll = untrack(() => new MessageScroll(node, session, () => sessions.schedule(session)));
    return () => {
      messageScroll = undefined;
    };
  });
  $effect(() => {
    if (pending && consentDialog) consentDialog.showModal();
  });
  $effect(() => {
    if (deleting && deleteDialog) deleteDialog.showModal();
  });
  async function connect() {
    if (!native) return;
    offline = '';
    try {
      const result = await discover();
      models = result.providers;
      version = result.version;
      for (const c of sessions.items)
        if (c.remote && (c.pendingCompact || c.messages.at(-1)?.status === 'streaming')) {
          sessions.errors.delete(c.id);
          void runner.recover(c).catch((e) => sessions.report(c, e));
        }
    } catch (e) {
      offline = String(e);
      models = [];
      version = '';
    }
  }
  async function reloadProviders() {
    providers = await store.list<Provider>('providers');
  }
  async function updatePreferences(p: Preferences) {
    await store.put('preferences', 'general', $state.snapshot(p));
    if (p.defaultTheme !== preferences.defaultTheme && p.defaultTheme !== 'remember')
      ontheme(
        p.defaultTheme === 'system'
          ? matchMedia('(prefers-color-scheme:dark)').matches
            ? 'dark'
            : 'light'
          : p.defaultTheme,
      );
    if (p.autoContext !== preferences.autoContext) current.context = undefined;
    if (
      p.selectedProvider !== preferences.selectedProvider &&
      !busy &&
      isBlankConversation(current) &&
      available.some((model) => model.id === p.selectedProvider)
    ) {
      current.providerId = p.selectedProvider;
      change(current);
    }
    preferences = p;
    localStorage.setItem('smartreader-next.startup-theme.v1', p.defaultTheme);
  }
  onMount(() => {
    attempt(async () => {
      const [prefs] = await Promise.all([
        store.list<Preferences>('preferences'),
        sessions.load(),
        reloadProviders(),
      ]);
      preferences = { ...defaultPreferences, ...prefs[0] };
      const theme = preferences.defaultTheme;
      if (theme !== 'remember')
        ontheme(
          theme === 'system' ? (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light') : theme,
        );
      ready = true;
      void connect();
    });
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        !open ||
        document.querySelector(
          'dialog[open],.region-capture,.slash-menu,.quote-to-chat,.translation,.message-actions:popover-open,.cm-search',
        )
      )
        return;
      e.stopImmediatePropagation();
      if (menu || history || renaming) dismiss();
      else visible(false);
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  });
  function outside(e: PointerEvent) {
    const t = e.target;
    if (!(t instanceof Element) || deleting || pending) return;
    if (!t.closest('.chat-header,.thread-rename')) {
      menu = false;
      renaming = false;
    }
    if (!t.closest('.chat-history,.thread-title')) history = false;
    if (!t.closest('.chat-compose')) composer?.dismiss();
  }
  function change(c: Conversation) {
    c.updated = Date.now();
    sessions.schedule(c);
  }
  function choose(id: string) {
    current.providerId = id;
    change(current);
    attempt(() => updatePreferences({ ...preferences, selectedProvider: id }));
  }
  function add(item: Attachment, prompt = '') {
    if (mismatch) restore();
    visible(true);
    if (current.draftAttachments.length >= 8) return sessions.report(current, '每次最多添加 8 个附件。');
    current.draftAttachments.push(item);
    if (prompt) current.draft += prompt;
    change(current);
  }
  function submit(action: 'send' | 'retry' | 'compact' = 'send') {
    const p = provider,
      c = current;
    if (!p || mismatch || c.archived || disconnected) return;
    const reading = {
      id: documentId,
      name: documentName,
      key: documentKey,
      pdf,
      outline,
      enabled: context,
      page,
      markdown,
    };
    if (busy) {
      if (action !== 'send' || runner.jobs.get(c.id)?.compact) return;
      runner.enqueue(c, reading);
      change(c);
      return;
    }
    const work = async () => {
      if (c !== current || documentId !== reading.id) return;
      notice = '';
      if (action === 'retry' && c.remote) {
        const index = c.messages.findLastIndex((m) => m.role === 'user');
        const child = await branch(index, true);
        if (child) await runner.run(child, p, reading);
      } else if (action === 'compact') await runner.compact(c, p);
      else await runner.run(c, p, reading, action === 'retry');
    };
    if (!preferences.consent || preferences.consentProvider !== `${p.id}@${p.baseUrl}`) pending = work;
    else attempt(work);
  }
  async function approve() {
    const work = pending;
    pending = null;
    await updatePreferences({
      ...preferences,
      consent: true,
      consentProvider: `${provider?.id}@${provider?.baseUrl}`,
    });
    await work?.();
  }
  async function select(c: Conversation) {
    dismiss();
    notice = '';
    if (c.documentId !== documentId) {
      try {
        await onopendocument(c.documentId, c.documentKey);
        await tick();
      } catch {
        notice = '原件不可用，可继续查看历史。';
      }
    }
    sessions.activate(c);
    sessions.schedule(current);
  }
  async function branch(i: number, edit = false) {
    const c = current,
      through = edit ? i - 1 : i;
    const titles = new Set(family.map(({ session }) => session.title.split(' · ')[0]));
    let index = family.length;
    while (titles.has(`分支 ${index}`)) index++;
    const child = forkConversation(c, through, index);
    if (edit) {
      child.draft = c.messages[i].text;
      child.draftAttachments = $state.snapshot(c.messages[i].attachments);
    }
    await forkRemote(c, child, through);
    if (current !== c) {
      sessions.items.unshift(child);
      await sessions.save(child);
      return;
    }
    sessions.activate(child);
    const active = current;
    await sessions.save(active);
    composer?.focus();
    return active;
  }
  async function modify(update: Partial<Conversation>) {
    const c = current;
    if (c.remote) await editRemote({ ...c, ...update });
    Object.assign(c, update);
    await sessions.save(c);
    if (update.archived && current === c) restore(true);
  }
  async function remove() {
    const c = deleting;
    if (!c) return;
    await sessions.remove(c);
    deleting = null;
    if (current === c) restore(true);
  }
  function download(format = 'json', all = false) {
    menu = false;
    const text =
      format === 'md'
        ? conversationMarkdown(current)
        : conversationPackage(all ? sessions.items.filter((c) => !isBlankConversation(c)) : [current]);
    downloadText(
      `SmartReader-${all ? '全部会话' : current.title}.${format}`,
      text,
      format === 'md' ? 'text/markdown' : 'application/json',
    );
  }
  async function load() {
    const file = importFile.files?.[0];
    importFile.value = '';
    if (!file) return;
    if (file.size > 32000000) throw Error('会话文件过大。');
    for (const c of importConversations(await file.text())) {
      await sessions.save(c);
      sessions.items.push(c);
    }
    history = true;
  }
  function execute(id: string) {
    dismiss();
    if (busy && ['agent', 'chat', 'archive'].includes(id)) return;
    switch (id) {
      case 'new':
        restore(true);
        composer?.focus();
        break;
      case 'branch':
        if (!busy && !mismatch && current.messages.length) attempt(() => branch(current.messages.length - 1));
        break;
      case 'history':
        history = true;
        break;
      case 'rename':
        title = current.title;
        renaming = true;
        break;
      case 'pin':
        current.pinned = !current.pinned;
        change(current);
        break;
      case 'archive':
        attempt(() => modify({ archived: !current.archived }));
        break;
      case 'import':
        importFile.click();
        break;
      case 'export':
        download();
        break;
      case 'agent':
      case 'chat':
        current.mode = id;
        change(current);
        break;
      case 'compact':
        submit('compact');
        break;
      case 'model':
        settings = true;
        break;
      case 'help':
        notice = `${shortcut('A', true)} 引用选区 · ${shortcut('X', true)} 截图 · @ 添加文档 · ${mac ? '⇧' : 'Shift+'}Enter 换行`;
        break;
      default:
        command(id);
    }
  }
</script>

<svelte:window onpointerdown={outside} onpagehide={() => void prepareSwitch()} />
<SelectionTools
  bind:this={selectionTools}
  {documentId}
  {rotation}
  hasPdf={!!pdf}
  {selection}
  {add}
  notice={(text) => {
    visible(true);
    notice = text;
  }}
>
  {#snippet translation(text, box, close)}
    {@const service = `${provider?.id}@${provider?.baseUrl}`}
    <Translation
      {text}
      {box}
      {close}
      {provider}
      allowed={preferences.translationProvider === service ||
        (preferences.consent && preferences.consentProvider === service)}
      approve={() => updatePreferences({ ...preferences, translationProvider: service })}
      configure={() => {
        close();
        settings = true;
      }}
    />
  {/snippet}
</SelectionTools>
{#if open}
  <aside class="ai-panel" aria-label="AI 对话">
    <header class="chat-header">
      <button
        class="thread-title"
        aria-label="会话历史"
        title={current.pinned ? `已置顶 · ${current.title}` : current.title}
        aria-expanded={history}
        onclick={() => {
          history = !history;
          menu = false;
        }}
      >
        {#if current.pinned}<Icon name="star" />{/if}<span>{current.title}</span><Icon name="down" />
      </button>
      <button class="configure" aria-label="配置模型" title="配置模型" onclick={() => (settings = true)}>
        <Icon name="sliders" />配置模型
      </button>
      <button
        aria-label="会话操作"
        title="会话操作"
        onclick={() => {
          menu = !menu;
          history = false;
        }}
      >
        <Icon name="more" />
      </button>
      <button aria-label="新建对话" title="新建对话" onclick={() => execute('new')}>
        <Icon name="note" />
      </button>
      <button aria-label="关闭 AI 对话" title="关闭对话" onclick={() => visible(false)}>
        <Icon name="close" />
      </button>
      {#if menu}
        <div class="session-menu">
          <button disabled={busy || mismatch || !current.messages.length} onclick={() => execute('branch')}>
            新建分支
          </button>
          <button onclick={() => execute('rename')}>重命名</button>
          <button onclick={() => execute('pin')}>{current.pinned ? '取消置顶' : '置顶'}</button>
          <button disabled={busy} onclick={() => execute('archive')}>
            {current.archived ? '取消归档' : '归档'}
          </button>
          <button disabled={busy} onclick={() => execute('compact')}>压缩历史</button>
          <button onclick={() => download()}>导出 JSON</button><button onclick={() => download('md')}>
            导出 Markdown
          </button>
          <button onclick={() => execute('import')}>导入会话</button>
          {#if native}<button
              onclick={() => {
                menu = false;
                void connect();
              }}
            >
              重连 OpenCode {version}
            </button>{/if}
          <button
            disabled={busy}
            class="ai-danger"
            onclick={() => {
              menu = false;
              deleting = current;
            }}
          >
            删除
          </button>
        </div>
      {/if}
    </header>
    {#if history}
      <SessionPicker
        items={sessions.items}
        doc={documentId}
        current={current.id}
        running={(id) => runner.jobs.has(id)}
        {select}
        remove={(c) => (deleting = c)}
        close={() => (history = false)}
        load={() => importFile.click()}
        download={() => download('json', true)}
      />
    {/if}
    {#if renaming}<form
        class="thread-rename"
        onsubmit={(e) => {
          e.preventDefault();
          renaming = false;
          attempt(() => modify({ title: title.trim() || current.title }));
        }}
      >
        <input aria-label="会话名称" bind:value={title} maxlength="80" /><button>保存名称</button>
      </form>{/if}
    {#if family.length > 1}
      <nav class="thread-parent" aria-label="对话分支">
        <Icon name="branch" />
        <select
          aria-label="切换分支"
          value={current.id}
          onchange={(e) => {
            const id = e.currentTarget.value;
            const target = family.find(({ session }) => session.id === id);
            if (target) void select(target.session);
          }}
        >
          {#each family as { session, depth } (session.id)}
            <option value={session.id}>
              {depth
                ? '　'.repeat(Math.min(depth - 1, 5)) + '↳ '
                : '原会话 · '}{session.title}{session.archived ? '（已归档）' : ''}
            </option>
          {/each}
        </select>
        {#if parent}<button title={parent.title} onclick={() => parent && select(parent)}>
            查看原会话
          </button>{/if}
      </nav>
    {/if}
    {#if notice || current.archived || (!busy && runner.jobs.size)}
      <div class="chat-notice">
        {notice || (current.archived ? '已归档' : '其他会话在后台继续')}
        {#if current.archived}<button onclick={() => execute('archive')}>取消归档</button>{/if}
      </div>
    {/if}
    <div
      class="chat-messages"
      bind:this={messages}
      onwheel={(event) => messageScroll?.wheel(event)}
      onscroll={() => messageScroll?.scroll()}
    >
      {#if !current.messages.length && !current.summary && !busy && provider && context && !current.archived && !mismatch}
        <div class="starter-list">
          <h3>{current.mode === 'agent' ? '查阅原文' : '阅读助手'}</h3>
          {#each starters as [icon, label, text]}
            <button
              onclick={() => {
                current.draft += (current.draft ? '\n' : '') + text;
                change(current);
                composer?.focus();
              }}
            >
              <Icon name={icon} />{label}
            </button>
          {/each}
        </div>
      {/if}
      {#if current.summary}<details class="compact-summary">
          <summary>早期历史已压缩</summary>
          <p>{current.summary}</p>
        </details>{/if}
      {#if ChatMessage}
        {#each current.messages as m, i (m.id)}
          {@const source = questions[i]}
          {@const selected = source?.attachments.find((a) => a.anchor?.from !== undefined)}
          <ChatMessage
            message={m}
            markdown={markdown !== undefined}
            onevidence={(n) => {
              if (mismatch) notice = '请先重新打开原件。';
              else onpage(n);
            }}
            disabled={busy || mismatch}
            onpage={(n, name) => {
              if (mismatch) {
                notice = '请先重新打开原件。';
                return;
              }
              onpage(n, sourceFor(current.messages, i, current.documentId, n, name), name);
            }}
            onfork={() => attempt(() => branch(i))}
            onedit={m.role === 'user' ? () => attempt(() => branch(i, true)) : undefined}
            onretry={m.role === 'assistant' && i === current.messages.length - 1
              ? () => submit('retry')
              : undefined}
            oninsert={insert && !mismatch && m.role === 'assistant'
              ? () =>
                  insert?.(
                    m.text,
                    current.documentName,
                    current.messages.slice(0, i).flatMap((v) => v.attachments),
                  )
              : undefined}
            onpreview={preview && selected && m.role === 'assistant'
              ? () => preview?.(m.proposal ?? m.text, selected)
              : undefined}
          />
          {#if current.inheritedCount === i + 1}
            <div class="branch-boundary">从此处分支</div>
          {/if}
        {/each}
      {/if}
      {#if !provider && ready && !offline}<button class="connect-model" onclick={() => (settings = true)}>
          {current.remote ? '请选择可用的 OpenCode 模型' : '添加 AI 服务…'}
        </button>{/if}
    </div>
    {#if disconnected || (offline && (!provider || current.remote))}<div class="chat-notice">
        {offline || '回复尚未同步'}<button onclick={() => void connect()}>重连</button>
      </div>{/if}
    {#if error}<div class="chat-notice ai-error" role="alert">
        {error}<button onclick={() => sessions.errors.delete(current.id)}>×</button>
      </div>{/if}
    {#if busy && (current.preparing || runner.jobs.get(current.id)?.compact)}
      <div class="run-progress" role="status">
        <span class="stream-cursor"></span>{current.preparing ? '正在准备上下文' : '正在压缩历史'}
      </div>
    {/if}
    <Composer
      bind:this={composer}
      bind:current={sessions.current}
      providers={available}
      {provider}
      {busy}
      {context}
      paused={current.scroll !== undefined}
      resume={() => messageScroll?.resume()}
      disabled={mismatch || !!current.archived || !ready || disconnected}
      command={execute}
      {change}
      send={() => submit()}
      stop={() => void runner.stop(current)}
      withdraw={(id) => runner.withdraw(current, id)}
      {choose}
      fail={(c, e) => sessions.report(c, e)}
      {references}
    />
  </aside>
{/if}
<input
  type="file"
  aria-label="导入会话文件"
  hidden
  bind:this={importFile}
  accept=".json,application/json"
  onchange={() => attempt(load)}
/>
{#if settings}<Settings
    {providers}
    {preferences}
    {models}
    {offline}
    {version}
    reconnect={connect}
    onproviders={reloadProviders}
    onpreferences={updatePreferences}
    onclose={() => (settings = false)}
  />{/if}
{#if deleting}<dialog
    class="ai-consent delete-conversation"
    bind:this={deleteDialog}
    aria-label="删除会话"
    oncancel={() => (deleting = null)}
  >
    <h3>删除这段会话？</h3>
    <p>将永久删除「{deleting.title}」及其消息和附件。</p>
    <div>
      <button onclick={() => (deleting = null)}>取消</button><button
        class="destructive-button"
        onclick={() => attempt(remove)}
      >
        删除会话
      </button>
    </div>
  </dialog>{/if}
{#if pending}<dialog
    class="ai-consent"
    bind:this={consentDialog}
    aria-label="确认发送到 AI 服务"
    oncancel={() => (pending = null)}
  >
    <h3>发送到 {provider?.name}？</h3>
    <p>
      问题、聊天记录、所选附件和{context ? '当前文档的正文或相关片段' : '你明确添加的引用'}将发送给 {provider?.baseUrl}。
    </p>
    <div>
      <button onclick={() => (pending = null)}>取消</button><button
        class="send-button"
        onclick={() => attempt(approve)}
      >
        同意并继续
      </button>
    </div>
  </dialog>{/if}
