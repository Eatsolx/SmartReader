<script lang="ts">
  import type { ToolName, ToolRun } from '../lib/ai/types';
  import Icon from './Icon.svelte';

  let {
    tools,
    live,
    markdown,
    onpage,
  }: {
    tools: ToolRun[];
    live: boolean;
    markdown: boolean;
    onpage: (page: number) => void;
  } = $props();

  const labels = {
    read_pages: ['document', '读取'],
    search_document: ['search', '检索'],
    document_info: ['info', '文档信息'],
    get_outline: ['sidebar', '查看目录'],
    get_selection: ['focus', '读取选区'],
    get_page_image: ['photo', '查看截图'],
    read_markdown: ['note', '读取笔记'],
    search_library: ['library', '检索引用'],
    propose_edit: ['note', '建议修改'],
  } as const satisfies Record<ToolName, readonly [string, string]>;

  function describe(run: ToolRun) {
    const [icon, action] = labels[run.tool];
    let subject = '';
    let output = run.result;
    try {
      const args = JSON.parse(run.input);
      if (typeof args?.query === 'string') subject = args.query;
      if (run.tool === 'read_pages' && Array.isArray(args?.pages)) {
        subject = `第 ${args.pages.filter(Number.isSafeInteger).join('、')} ${markdown ? '段' : '页'}`;
      }
      if (run.tool === 'document_info' && run.status === 'done') {
        const info = JSON.parse(output);
        if (typeof info?.name === 'string' && Number.isSafeInteger(info.pages)) {
          subject = info.name;
          output = markdown
            ? `共 ${info.pages} 段`
            : `共 ${info.pages} 页，${info.extractablePages} 页有可提取文字`;
        }
      }
      if (run.tool === 'propose_edit' && typeof args?.text === 'string') output = args.text;
    } catch {
      /* Older imported runs may only have plain text. */
    }
    const pages =
      run.status === 'done' && ['read_pages', 'search_document'].includes(run.tool)
        ? [...new Set(Array.from(output.matchAll(/(?:^|\n\n)\[p\.(\d{1,6})\]/g), (m) => Number(m[1])))].slice(
            0,
            8,
          )
        : [];
    return { icon, action, subject, output, pages };
  }

  let expanded = $state<boolean>();
  const failed = $derived(tools.some((t) => t.status === 'error'));
  const running = $derived(live && tools.at(-1)?.status === 'running');
  const open = $derived(expanded ?? (live || failed));
</script>

<details class="agent-tools" {open}>
  <summary
    onclick={(event) => {
      event.preventDefault();
      expanded = !open;
    }}
  >
    <Icon name="down" />
    {#if failed}执行出错{:else if running}正在{labels[
        tools.at(-1)!.tool
      ][1]}{:else if tools.every((t) => t.status === 'done')}已完成 {tools.length} 步{:else}已中断{/if}
  </summary>
  {#each tools as run (run.id)}
    {@const item = describe(run)}
    <details class:tool-error={run.status === 'error'}>
      <summary>
        <Icon name={item.icon} />
        <span>{item.action}</span>
        <span class="subject" title={item.subject}>{item.subject}</span>
        {#if run.status === 'error'}失败{:else if run.status === 'running'}{live
            ? '进行中'
            : '已中断'}{:else}<Icon name="down" />{/if}
      </summary>
      {#if item.pages.length}
        <div class="evidence-pages">
          {#each item.pages as n}
            <button onclick={() => onpage(n)}>第 {n} {markdown ? '段' : '页'}</button>
          {/each}
        </div>
      {/if}
      <p>{item.output || (live && run.status === 'running' ? '正在读取…' : '无结果')}</p>
    </details>
  {/each}
</details>

<style>
  .agent-tools {
    margin: 0 0 12px;
    color: var(--muted);
    font-size: 12px;
  }
  summary {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 28px;
    cursor: pointer;
    user-select: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover,
  .agent-tools[open] > summary {
    color: var(--text);
  }
  summary :global(svg) {
    width: 15px;
    height: 15px;
    flex: none;
  }
  .agent-tools:not([open]) > summary :global(svg),
  details details:not([open]) > summary :global(svg:last-child) {
    transform: rotate(-90deg);
  }
  details details {
    margin-left: 7px;
    border-left: 1px solid var(--line);
    padding: 1px 0 1px 13px;
  }
  .subject {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text);
  }
  .tool-error,
  .tool-error summary {
    color: #d04c46;
  }
  p {
    margin: 3px 0 9px;
    max-height: 180px;
    overflow: auto;
    white-space: pre-wrap;
    user-select: text;
    line-height: 1.65;
  }
  .evidence-pages {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 4px 0 8px;
  }
  .evidence-pages button {
    background: var(--well);
    border-radius: 6px;
    min-height: 22px;
    padding: 2px 6px;
    color: var(--mac-accent);
  }
</style>
