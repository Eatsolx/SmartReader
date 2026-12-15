<script lang="ts">
  import { onMount } from 'svelte';
  import type { DocumentTab } from '../lib/state/workspace';
  import Icon from './Icon.svelte';

  let {
    tabs,
    current,
    select,
    chooseFile,
    library,
    create,
    close,
  }: {
    tabs: DocumentTab[];
    current: string;
    select: (key: string) => void;
    chooseFile: () => void;
    library: () => void;
    create: () => void;
    close: () => void;
  } = $props();
  let list: HTMLDivElement;
  onMount(() => {
    const root = list;
    root.querySelector('button')?.focus({ preventScroll: true });
    root.addEventListener('keydown', navigate);
    return () => root.removeEventListener('keydown', navigate);
  });

  function navigate(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = [...list.querySelectorAll('button')];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
  }
</script>

<div class="pane-picker" role="group" aria-label="选择分屏文档" bind:this={list}>
  <header>在此分屏打开</header>
  <button onclick={() => select(current)}><Icon name="copy" />继续阅读当前文档</button>
  {#each tabs as tab (tab.key)}
    {#if tab.key !== current}
      <button onclick={() => select(tab.key)} title={tab.name}>
        <Icon name={tab.key.startsWith('note:') ? 'note' : 'document'} /><span>{tab.name}</span>
      </button>
    {/if}
  {/each}
  <hr />
  <button onclick={chooseFile}><Icon name="open" />打开文件…</button>
  <button onclick={library}><Icon name="library" />从文档库选择…</button>
  <button onclick={create}><Icon name="newDocument" />新建 Markdown</button>
  <hr />
  <button onclick={close}><Icon name="close" />关闭分屏</button>
</div>

<style>
  .pane-picker {
    position: absolute;
    z-index: 6;
    inset: 0;
    margin: auto;
    width: min(272px, 94%);
    height: fit-content;
    max-height: calc(100% - 16px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 6px;
    color: var(--text);
    background: var(--mac-panel);
    backdrop-filter: blur(18px);
    border: 1px solid var(--mac-hairline);
    border-radius: 15px;
    box-shadow: var(--mac-shadow);
    user-select: none;
  }
  header {
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
  button {
    display: flex;
    align-items: center;
    width: 100%;
    gap: 9px;
    padding: 7px 10px;
    border-radius: 8px;
    font-size: 13px;
    text-align: left;
  }
  button:is(:hover, :focus-visible) {
    background: var(--workspace-selection);
    color: white;
    outline: none;
  }
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  hr {
    border: 0;
    border-top: 1px solid var(--mac-hairline);
    margin: 4px 9px;
  }
</style>
