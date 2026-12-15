<script lang="ts">
  import type { Direction } from '../lib/state/tiling';
  import { mac } from '../lib/platform/desktop';
  import Icon from './Icon.svelte';
  let {
    tiled,
    split,
    canSplit,
    choose,
    preview,
    single,
    close,
  }: {
    tiled: boolean;
    split: (direction: Direction) => void;
    canSplit: (direction: Direction) => boolean;
    choose: () => void;
    preview?: () => void;
    single: () => void;
    close: () => void;
  } = $props();
  const directions = [
    ['right', '向右分屏', '→'],
    ['down', '向下分屏', '↓'],
    ['left', '向左分屏', '←'],
    ['up', '向上分屏', '↑'],
  ] as const;
  let menu: HTMLDivElement;
  function toggle(e: MouseEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu.style.top = `${rect.bottom + 7}px`;
    menu.style.right = `${Math.max(8, Math.min(innerWidth - 225, innerWidth - rect.right))}px`;
    menu.togglePopover();
  }
</script>

<button
  title="分屏"
  aria-label="分屏"
  aria-pressed={tiled}
  onpointerdown={(e) => e.stopPropagation()}
  onclick={toggle}
>
  <Icon name="split" />
</button>
<div class="split-menu" bind:this={menu} popover="auto" role="group" aria-label="分屏布局">
  {#if preview}
    <button
      disabled={!canSplit('right')}
      onclick={() => {
        menu.hidePopover();
        preview?.();
      }}
    >
      <Icon name="eye" />在右侧预览
    </button>
    <hr />
  {/if}
  {#each directions as [dir, label, arrow]}
    <button
      disabled={!canSplit(dir)}
      onclick={() => {
        menu.hidePopover();
        split(dir);
      }}
    >
      <span>{arrow}</span>{label}<kbd>{mac ? '⌘⌥⇧' : 'Ctrl+Alt+Shift+'}{arrow}</kbd>
    </button>
  {/each}
  {#if tiled}
    <hr />
    <button
      onclick={() => {
        menu.hidePopover();
        choose();
      }}
    >
      切换分屏文档…
    </button>
    <button
      onclick={() => {
        menu.hidePopover();
        close();
      }}
    >
      关闭当前分屏
    </button>
    <button
      onclick={() => {
        menu.hidePopover();
        single();
      }}
    >
      仅保留当前分屏
    </button>
  {/if}
</div>

<style>
  .split-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 5px;
    width: 216px;
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 13px;
    background: var(--surface);
    box-shadow: 0 8px 32px #0002;
    font-size: 13px;
    max-height: calc(100vh - 64px);
    overflow: auto;
  }
  .split-menu button {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 6px 9px;
    border-radius: 8px;
    color: inherit;
  }
  .split-menu kbd {
    margin-left: auto;
    font: inherit;
    font-size: 11px;
    opacity: 0.7;
    background: none;
    border: none;
  }
  .split-menu button:enabled:is(:hover, :focus-visible) {
    color: white;
    background: var(--mac-accent);
  }
  hr {
    border: 0;
    border-top: 1px solid var(--line);
    margin: 4px 7px;
  }
</style>
