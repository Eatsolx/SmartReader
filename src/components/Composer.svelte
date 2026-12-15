<script lang="ts">
  import { shortcut } from '../lib/platform/desktop';
  import { glint } from '../lib/glint';
  import Icon from './Icon.svelte';
  import { tick } from 'svelte';
  import { fileAttachment } from '../lib/ai/attachments';
  import type { Attachment, Conversation, Provider } from '../lib/ai/types';
  let {
    current = $bindable(),
    providers,
    provider,
    busy,
    context,
    paused,
    resume,
    disabled,
    command,
    change,
    send,
    stop,
    withdraw,
    choose,
    fail,
    references,
  }: {
    current: Conversation;
    providers: Provider[];
    provider?: Provider;
    busy: boolean;
    context: boolean;
    paused: boolean;
    resume: () => void;
    disabled: boolean;
    command: (id: string) => void;
    change: (c: Conversation) => void;
    send: () => void;
    stop: () => void;
    choose: (id: string) => void;
    withdraw: (id: string) => void;
    fail: (c: Conversation, e: unknown) => void;
    references: () => Promise<{ name: string; load: () => Promise<Attachment> }[]>;
  } = $props();
  const commands = [
    ['compact', '压缩早期历史'],
    ['new', '新建文档对话'],
    ['history', '查找历史会话'],
    ['attach', '添加文件或图片'],
    ['quote', '添加选中文字'],
    ['region', '框选页面区域'],
    ['agent', '切换只读 Agent'],
    ['chat', '切换对话模式'],
    ['rename', '重命名会话'],
    ['pin', '置顶／取消置顶'],
    ['archive', '归档当前会话'],
    ['export', '导出当前会话'],
    ['import', '导入会话记录'],
    ['model', '模型与 API 设置'],
    ['help', '使用帮助'],
  ];
  let file: HTMLInputElement, input: HTMLTextAreaElement;
  let uploading = $state(false),
    dismissed = $state(false),
    index = $state(0);
  let preview = $state<Attachment>(),
    dialog = $state<HTMLDialogElement>();
  $effect(() => {
    if (preview && dialog) dialog.showModal();
  });
  let options = $state<Awaited<ReturnType<typeof references>>>([]);
  const query = $derived(/^\/([\w-]*)$/.exec(current.draft.trim())?.[1]);
  const mention = $derived(/(?:^|\s)@([^@\n]*)$/.exec(current.draft)?.[1]);
  const choices = $derived(
    dismissed || query === undefined ? [] : commands.filter(([id]) => id.startsWith(query)),
  );
  const docs = $derived(
    dismissed || mention === undefined
      ? []
      : options.filter((d) => d.name.toLowerCase().includes(mention.toLowerCase())).slice(0, 12),
  );
  const valid = $derived(
    !disabled && !uploading && (!!current.draft.trim() || current.draftAttachments.length > 0),
  );
  export function focus() {
    input?.focus();
  }
  export function attach() {
    file.click();
  }
  export function dismiss() {
    dismissed = true;
  }
  export async function files(batch: File[] | Promise<File[]>) {
    const c = current;
    try {
      if (uploading) {
        await batch;
        return fail(c, '请等待上一批附件处理完成。');
      }
    } catch (e) {
      return fail(c, e);
    }
    uploading = true;
    try {
      const list = await batch;
      if (c.draftAttachments.length + list.length > 8) throw Error('每次最多添加 8 个附件。');
      const items = await Promise.all(list.map(fileAttachment));
      if (c.draftAttachments.length + items.length > 8) throw Error('每次最多添加 8 个附件。');
      c.draftAttachments.push(...items);
      change(c);
    } catch (e) {
      fail(c, e);
    } finally {
      uploading = false;
      if (file) file.value = '';
    }
  }
  function resize() {
    if (input) {
      input.style.height = 'auto';
      input.style.height = `${Math.min(190, input.scrollHeight)}px`;
    }
  }
  $effect(() => {
    void current.draft;
    void tick().then(resize);
  });
  $effect(() => {
    if (!input) return;
    const observer = new ResizeObserver(resize);
    observer.observe(input.parentElement!);
    return () => observer.disconnect();
  });
  function edit() {
    current.draft = input.value;
    dismissed = false;
    index = 0;
    change(current);
    if (mention !== undefined && (current.draft.endsWith('@') || !options.length)) {
      const target = current;
      void references()
        .then((v) => {
          if (current === target) options = v;
        })
        .catch((e) => fail(target, e));
    }
  }
  async function cite(doc: (typeof options)[number]) {
    if (uploading) return;
    const c = current;
    try {
      if (c.draftAttachments.length >= 8) throw Error('最多添加 8 个附件。');
      uploading = true;
      dismiss();
      const draft = c.draft;
      const item = await doc.load();
      if (c.draftAttachments.length >= 8) throw Error('最多添加 8 个附件。');
      c.draftAttachments.push(item);
      if (c.draft === draft) c.draft = draft.replace(/@[^@\n]*$/, '');
      change(c);
      if (c === current) focus();
    } catch (e) {
      fail(c, e);
    } finally {
      uploading = false;
    }
  }
  function execute(id: string) {
    current.draft = '';
    change(current);
    dismiss();
    if (id === 'attach') attach();
    else command(id);
  }
  function submit() {
    if (choices.length) return execute(choices[index % choices.length][0]);
    if (docs.length) return void cite(docs[index % docs.length]);
    if (valid) send();
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return;
    const n = choices.length || docs.length;
    if (n && ['ArrowUp', 'ArrowDown', 'Tab', 'Escape'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') dismiss();
      else if (e.key === 'Tab') submit();
      else index = (index + n + (e.key === 'ArrowUp' ? -1 : 1)) % n;
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }
  function paste(e: ClipboardEvent) {
    const images = Array.from(e.clipboardData?.files ?? []);
    if (images.length) {
      e.preventDefault();
      void files(images);
    }
  }
</script>

<div
  class="chat-compose"
  role="group"
  ondragover={(e) => e.preventDefault()}
  ondrop={(e) => {
    e.preventDefault();
    void files(Array.from(e.dataTransfer?.files ?? []));
  }}
>
  {#if paused}
    <button class="jump-latest" title="回到最新消息" aria-label="回到最新消息" onclick={resume}>
      <Icon name="send" />
    </button>
  {/if}
  <div class="question-queue">
    {#each current.queued ?? [] as item (item.id)}
      <div class="queue-item">
        {busy ? '等待发送' : '已暂停'} · {(item.text || item.attachments[0]?.name || '附件').slice(0, 28)}
        {#if !busy}<button
            disabled={!!current.draft || !!current.draftAttachments.length}
            onclick={() => {
              withdraw(item.id);
              current.draft = item.text;
              current.draftAttachments = item.attachments;
              change(current);
              focus();
            }}
          >
            恢复到输入框
          </button>{/if}
        <button
          onclick={() => {
            withdraw(item.id);
            change(current);
          }}
        >
          撤回
        </button>
      </div>
    {/each}
  </div>
  {#if choices.length || docs.length}
    <div class="slash-menu" role="listbox" tabindex="-1" aria-label="对话命令">
      {#each choices as [id, label], i}<button
          role="option"
          aria-selected={i === index}
          class:active={i === index}
          onclick={() => execute(id)}
        >
          /{id} <small>{label}</small>
        </button>{/each}
      {#each docs as doc, i}<button
          role="option"
          aria-selected={i === index}
          class:active={i === index}
          onclick={() => cite(doc)}
        >
          @ {doc.name}
        </button>{/each}
    </div>
  {/if}
  <div class="writing-well lens" use:glint>
    <div class="source-row">
      <label class="source-chip" title={current.coverage ?? '附带文档正文'}>
        <input
          type="checkbox"
          aria-label="附带文档正文"
          checked={context}
          disabled={busy}
          onchange={(e) => {
            current.context = e.currentTarget.checked;
            change(current);
          }}
        />
        <Icon name="document" /><span>{current.documentName || '当前文档'}</span>
      </label>
      <button
        class="context-info"
        title="查看上下文范围"
        aria-label="查看上下文范围"
        onclick={() =>
          (preview = {
            id: current.id,
            type: 'text',
            name: '文档上下文',
            text:
              (context
                ? '本次：按模型预算附带当前文档。长文档优先选择当前页和与问题相关的段落。'
                : '本次：不自动附带正文。') +
              '\n已选附件和已有对话仍会发送。' +
              (current.coverage ? `\n\n上次：${current.coverage}` : ''),
          })}
      >
        <Icon name="info" />
      </button>
      {#if current.mode === 'agent'}<span class="agent-scope" title="仅检索已授权内容">只读</span>{/if}
    </div>
    {#if current.draftAttachments.length}<div class="draft-attachments">
        {#each current.draftAttachments as item, i}
          <div class="attachment-chip">
            <button title={`预览 ${item.name}`} onclick={() => (preview = item)}>
              {#if item.data}<img src={item.data} alt="预览" />{/if}<span>{item.name}</span>
            </button>
            <button
              aria-label={`移除 ${item.name}`}
              onclick={() => {
                current.draftAttachments.splice(i, 1);
                change(current);
              }}
            >
              ×
            </button>
          </div>
        {/each}
      </div>{/if}
    <textarea
      rows="2"
      bind:this={input}
      value={current.draft}
      aria-label="聊天输入"
      placeholder={uploading
        ? '正在处理附件…'
        : current.mode === 'agent'
          ? '让 Agent 查找或核实…'
          : '输入问题…'}
      oninput={edit}
      onkeydown={key}
      onpaste={paste}></textarea>
    <div class="compose-controls">
      <input
        type="file"
        multiple
        hidden
        bind:this={file}
        onchange={(e) => void files(Array.from(e.currentTarget.files ?? []))}
      />
      <button aria-label="添加附件" title="添加附件" disabled={uploading} onclick={attach}>
        <Icon name="attach" />
      </button>
      <button
        aria-label="框选文档区域"
        title="框选文档区域 {shortcut('X', true)}"
        onclick={() => command('region')}
      >
        <Icon name="focus" />
      </button>
      <span class="command-hint">/ 命令　@ 引用</span>
      {#if busy}
        {#if valid}<button aria-label="加入队列" title="加入队列" onclick={submit}>
            <Icon name="send" />
          </button>{/if}
        <button class="send-button stop" aria-label="停止" title="停止" onclick={stop}>停止</button>
      {:else}<button
          class="send-button"
          title="发送 · Enter"
          aria-label="发送"
          disabled={!valid || (!provider && !choices.length)}
          onclick={submit}
        >
          <Icon name="send" />发送
        </button>{/if}
    </div>
  </div>
  <div class="compose-tray">
    <div class="chat-mode" role="group" aria-label="AI 模式">
      <button aria-pressed={current.mode !== 'agent'} disabled={busy} onclick={() => command('chat')}>
        对话
      </button>
      <button
        aria-pressed={current.mode === 'agent'}
        disabled={busy}
        aria-label="Agent 只读"
        onclick={() => command('agent')}
      >
        Agent
      </button>
    </div>
    <div class="model-picker">
      <span>{provider?.model ?? '选择模型'}</span><Icon name="down" />
      <select
        aria-label="当前 AI 服务"
        disabled={busy || !providers.length}
        title={provider ? `${provider.name} · ${provider.model}` : '选择模型'}
        value={provider?.id ?? ''}
        onchange={(e) => choose(e.currentTarget.value)}
      >
        {#if !provider}<option value="">选择模型</option>{/if}
        {#each providers as p}<option value={p.id}>{p.name} · {p.model}</option>{/each}
      </select>
    </div>
  </div>
</div>
{#if preview}
  <dialog
    bind:this={dialog}
    class="composer-preview"
    aria-label={preview.name}
    onclose={() => (preview = undefined)}
  >
    <header><strong>{preview.name}</strong><button onclick={() => dialog?.close()}>关闭</button></header>
    {#if preview.data}<img alt={preview.name} src={preview.data} />{:else}<pre>{preview.text}</pre>{/if}
  </dialog>
{/if}
