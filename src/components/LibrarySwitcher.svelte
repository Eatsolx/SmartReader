<script lang="ts">
  import { onMount } from 'svelte';
  import * as library from '../lib/library/store';
  import Icon from './Icon.svelte';

  let {
    root,
    disabled,
    choose,
    onerror,
  }: {
    root: string | null;
    disabled: boolean;
    choose: (recent?: string) => void;
    onerror: (reason: unknown) => void;
  } = $props();
  let paths = $state<string[]>([]);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();

  async function load() {
    paths = await library.recent();
  }
  onMount(() => {
    // The last library may be offline at launch. Keep the others reachable.
    if (!root) void load().catch(onerror);
  });
  function position() {
    if (!menu || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const sidebar = trigger.closest('.library-nav')?.getBoundingClientRect();
    menu.style.left = `${sidebar?.left ?? rect.left}px`;
    menu.style.width = `${sidebar?.width ?? rect.width}px`;
    menu.style.bottom = `${innerHeight - rect.top + 5}px`;
    menu.style.maxHeight = `${Math.min(340, rect.top - 12)}px`;
  }
  function opening(event: ToggleEvent) {
    if (event.newState !== 'open') return;
    position();
    void load().catch(onerror);
  }
  function select(path?: string) {
    menu?.hidePopover();
    if (path !== root) choose(path);
  }
  async function forget(path: string) {
    await library.forget(path);
    paths = paths.filter((p) => p !== path);
  }
</script>

<svelte:window onresize={() => menu?.matches(':popover-open') && position()} />

{#if !root && !paths.length}
  <button class="primary" {disabled} onclick={() => choose()}>选择文档库文件夹…</button>
{:else}
  <button bind:this={trigger} {disabled} popovertarget="library-switcher">
    <span>选择／切换文档库…</span><Icon name="up" />
  </button>
  <div
    id="library-switcher"
    class="library-switcher"
    bind:this={menu}
    popover="auto"
    role="group"
    aria-label="切换文档库"
    onbeforetoggle={opening}
  >
    {#each paths as path (path)}
      {@const name = path.split(/[\\/]/).at(-1) || path}
      <div class="entry" class:current={path === root}>
        <button title={path} aria-current={path === root ? 'true' : undefined} onclick={() => select(path)}>
          <span>{name}</span>
        </button>
        <button
          class="forget"
          title="仅从列表移除"
          aria-label={`从列表移除 ${name}`}
          onclick={() => void forget(path).catch(onerror)}
        >
          <Icon name="close" />
        </button>
      </div>
    {/each}
    <button class="pick" onclick={() => select()}><Icon name="plus" />选择其他文件夹…</button>
  </div>
{/if}

<style>
  button[popovertarget] {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  button[popovertarget] :global(svg),
  .forget :global(svg) {
    flex: none;
    width: 14px;
    color: var(--muted);
  }
  .library-switcher {
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    padding: 5px;
    overflow: auto;
    border: 1px solid var(--workspace-line);
    border-radius: 13px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--floating-shadow);
    font-size: 13px;
  }
  .entry,
  .pick {
    display: flex;
    align-items: center;
    border-radius: 8px;
  }
  .entry.current {
    color: var(--mac-accent);
    background: var(--well);
  }
  .entry button:first-child {
    flex: 1;
    min-width: 0;
    text-align: left;
  }
  .entry span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .library-switcher button:hover {
    background: var(--well);
  }
  .library-switcher .pick {
    width: 100%;
    padding-inline: 4px;
    gap: 3px;
    font-size: 12px;
    white-space: nowrap;
    color: var(--mac-accent);
    position: sticky;
    bottom: 0;
    background: var(--surface);
  }
</style>
