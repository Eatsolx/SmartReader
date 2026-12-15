<script lang="ts">
  import { tick } from 'svelte';
  import type { Message } from '../lib/ai/types';
  import { downloadText } from '../lib/platform/files';
  import AgentTrace from './AgentTrace.svelte';
  import Icon from './Icon.svelte';
  import Markdown from './Markdown.svelte';
  let {
    message,
    markdown,
    onevidence,
    onpage,
    onfork,
    onedit,
    onretry,
    oninsert,
    onpreview,
    disabled = false,
  }: {
    message: Message;
    markdown: boolean;
    onevidence: (page: number) => void;
    onpage: (page: number, name?: string) => void;
    onfork?: () => void;
    onedit?: () => void;
    onretry?: () => void;
    oninsert?: () => void;
    onpreview?: () => void;
    disabled?: boolean;
  } = $props();
  let copied = $state(false);
  const live = $derived(message.status === 'streaming' && !message.error);
  const agent = $derived(message.mode === 'agent' || !!message.tools?.length);
  let menuOpen = $state(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(message.text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      copied = false;
    }
  }
  function exportReply() {
    downloadText(`SmartReader-${message.created}.md`, message.text);
  }
  function contextActions(node: HTMLElement) {
    const menu = node.querySelector<HTMLElement>('.message-actions')!;
    // WebKit dispatches contextmenu before pointerup. An auto popover would
    // dismiss itself on that same click, before a menu item can be chosen.
    function close() {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      menu.hidePopover();
    }
    function outside(event: PointerEvent) {
      if (!event.composedPath().includes(menu)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    }
    function show(e: MouseEvent) {
      if (!window.getSelection()?.isCollapsed) return;
      e.preventDefault();
      menuOpen = true;
      void tick().then(() => {
        if (!node.isConnected) return;
        menu.showPopover();
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape, true);
        menu.style.left = `${Math.max(4, Math.min(e.clientX, innerWidth - menu.offsetWidth - 6))}px`;
        menu.style.top = `${Math.max(4, Math.min(e.clientY, innerHeight - menu.offsetHeight - 6))}px`;
        menu.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true });
      });
    }
    node.addEventListener('contextmenu', show);
    menu.addEventListener('click', close);
    return {
      destroy() {
        if (menuOpen) close();
        node.removeEventListener('contextmenu', show);
        menu.removeEventListener('click', close);
      },
    };
  }
</script>

{#snippet actions(inMenu = false)}
  <button aria-label="复制消息" title={copied ? '已复制' : '复制消息'} onclick={copy}>
    <Icon name={copied ? 'check' : 'copy'} />{copied ? '已复制' : '复制'}
  </button>
  {#if onedit}<button {disabled} title="编辑为新分支" onclick={onedit}>
      <Icon name="note" />编辑为新分支
    </button>{/if}
  {#if onretry}<button {disabled} title="重试" onclick={onretry}><Icon name="rotate" />重试</button>{/if}
  {#if onfork}<button
      class="branch-action"
      {disabled}
      aria-label="从此处分支"
      title="从此处分支"
      onclick={onfork}
    >
      <Icon name="branch" />{inMenu ? '从此处分支' : '分支'}
    </button>{/if}
  {#if message.status === 'done'}
    {#if oninsert}<button title="插入笔记" onclick={oninsert}><Icon name="note" />插入笔记</button>{/if}
    <button title="导出回答" onclick={exportReply}><Icon name="export" />导出回答</button>
    {#if onpreview}<button class="preview-edit" {disabled} onclick={onpreview}>预览修改</button>{/if}
  {/if}
{/snippet}
<article
  use:contextActions
  class:from-user={message.role === 'user'}
  class="chat-message"
  aria-label={message.role === 'user' ? '我的消息' : 'AI 回复'}
>
  <div
    popover="manual"
    class="message-actions"
    ontoggle={(e) => (menuOpen = e.currentTarget.matches(':popover-open'))}
  >
    {#if menuOpen}
      {@render actions(true)}
    {/if}
  </div>
  {#if message.attachments.length}<div class="message-attachments">
      {#each message.attachments as a}{#if a.type === 'image' && a.data}<img
            src={a.data}
            alt={a.name}
            loading="lazy"
          />{:else}<details>
            <summary>{a.name}{a.page ? ` · p.${a.page}` : ''}</summary>
            <pre>{a.text?.slice(0, 12000)}</pre>
          </details>{/if}{/each}
    </div>{/if}
  {#if message.tools?.length}
    <AgentTrace tools={message.tools} live={live && !message.text} {markdown} onpage={onevidence} />
  {/if}
  {#if message.text}<div class="message-body">
      {#if message.role === 'assistant'}<Markdown text={message.text} {onpage} />{:else}{message.text}{/if}
    </div>{/if}
  {#if live && message.tools?.at(-1)?.status !== 'running'}
    <div class="run-progress" role="status" aria-label="正在生成">
      <span class="stream-cursor"></span>{message.text
        ? '正在回答'
        : message.tools?.length
          ? '正在分析结果'
          : '正在思考'}
    </div>
  {/if}
  {#if message.error}<p class="ai-error">{message.error}</p>{/if}{#if message.status === 'stopped'}<p
      class="ai-muted"
    >
      已停止 · 内容已保存
    </p>{/if}
  {#if message.superseded}<p class="ai-muted">已重新生成</p>{/if}
  {#if !live}
    <footer>
      {#if message.role === 'assistant' && (agent || message.model)}
        <span class="reply-model" title={message.model}>
          {agent ? 'Agent' : '对话'}{message.model ? ` · ${message.model}` : ''}
        </span>
      {/if}
      <time
        datetime={new Date(message.created).toISOString()}
        title={new Date(message.created).toLocaleString()}
      >
        {new Date(message.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </time>
      {@render actions()}
    </footer>
  {/if}
</article>
