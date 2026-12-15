<script lang="ts">
  import type { Conversation } from '../lib/ai/types';
  import { hasConversation, hasDraft, matchesConversation } from '../lib/ai/conversations';
  import { onMount } from 'svelte';
  let {
    items,
    doc,
    current,
    running,
    select,
    remove,
    close,
    load,
    download,
  }: {
    items: Conversation[];
    doc: string;
    current: string;
    running: (id: string) => boolean;
    select: (c: Conversation) => void;
    remove: (c: Conversation) => void;
    close: () => void;
    load: () => void;
    download: () => void;
  } = $props();
  let query = $state(''),
    scope = $state('all'),
    expanded = $state(false),
    input: HTMLInputElement;
  const results = $derived(
    items
      .filter(
        (c) =>
          (scope === 'drafts' ? !hasConversation(c) && hasDraft(c) : hasConversation(c)) &&
          (scope === 'archived' ? c.archived : !c.archived) &&
          (scope !== 'document' || c.documentId === doc) &&
          (scope !== 'pinned' || c.pinned) &&
          matchesConversation(c, query),
      )
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated),
  );
  const groups = $derived([
    { name: '当前文档', items: results.filter((c) => c.documentId === doc) },
    { name: '最近会话', items: results.filter((c) => c.documentId !== doc) },
  ]);
  onMount(() => input.focus());
</script>

<section class="chat-history" aria-label="本机会话历史">
  <div class="picker-search">
    <input
      type="search"
      aria-label="搜索会话历史"
      placeholder="搜索会话…"
      bind:value={query}
      bind:this={input}
    />
    <select aria-label="筛选会话历史" bind:value={scope}>
      <option value="all">全部</option><option value="document">当前文档</option><option value="pinned">
        置顶
      </option><option value="archived">归档</option><option value="drafts">草稿</option>
    </select>
    <button aria-label="关闭会话历史" onclick={close}>×</button>
  </div>
  <div class="history-results">
    {#each groups as group}
      {#if group.items.length}<h4>{group.name}</h4>{/if}
      {#each group.items.slice(0, expanded || query || scope !== 'all' ? undefined : 5) as c (c.id)}
        <div class="history-row" class:active={c.id === current}>
          <button class="history-thread" onclick={() => select(c)}>
            <strong>
              {running(c.id) ? '◌ ' : c.unread ? '● ' : c.pinned ? '◆ ' : ''}{hasConversation(c)
                ? c.title
                : c.draft.trim().slice(0, 44) || '附件草稿'}
            </strong>
            <span>{c.documentName} · {new Date(c.updated).toLocaleDateString()}</span>
          </button>
          <button
            class="history-delete ai-danger"
            aria-label={`删除会话 ${c.title}`}
            disabled={running(c.id)}
            onclick={() => remove(c)}
          >
            ×
          </button>
        </div>
      {/each}
    {/each}
    {#if !results.length}<p class="history-empty">暂无会话</p>{/if}
  </div>
  <footer>
    <button onclick={() => (expanded = !expanded)}>{expanded ? '收起' : '查看全部会话…'}</button><button
      onclick={load}
    >
      导入
    </button><button onclick={download}>全部导出</button>
  </footer>
</section>
