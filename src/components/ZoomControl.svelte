<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { parseZoom } from '../lib/state/zoom';

  let {
    scale,
    open = $bindable(false),
    onzoom,
    onfit,
  }: {
    scale: number;
    open?: boolean;
    onzoom: (scale: number) => void;
    onfit: () => void;
  } = $props();
  let host: HTMLDivElement;
  let input = $state<HTMLInputElement>();
  let draft = $state('100');
  let invalid = $state(false);
  let modified = $state(false);

  $effect(() => {
    if (!modified) draft = String(Math.round(scale * 1000) / 10);
  });

  async function toggle() {
    if (open) {
      open = false;
      return;
    }
    draft = String(Math.round(scale * 1000) / 10);
    modified = false;
    invalid = false;
    open = true;
    await tick();
    input?.focus();
    input?.select();
  }
  function commit(close = false) {
    const value = parseZoom(draft);
    invalid = value === null;
    if (value !== null) {
      if (modified) onzoom(value);
      modified = false;
      if (close) open = false;
    }
  }
  onMount(() => {
    const outside = (event: PointerEvent) => {
      if (open && !host.contains(event.target as Node)) {
        commit();
        open = false;
      }
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  });
</script>

<div class="zoom-control" bind:this={host}>
  <button
    class="zoom-label"
    aria-label="调整缩放比例"
    title="输入比例或拖动调整"
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={toggle}
  >
    {Math.round(scale * 100)}%
  </button>
  {#if open}
    <div class="zoom-popover" role="dialog" tabindex="-1" aria-label="调整缩放">
      <input
        class="zoom-slider"
        type="range"
        min="25"
        max="400"
        step="1"
        value={scale * 100}
        aria-label="缩放滑条"
        aria-valuetext={`${Math.round(scale * 100)}%`}
        oninput={(event) => {
          const percent = Number(event.currentTarget.value);
          draft = String(percent);
          modified = false;
          invalid = false;
          onzoom(percent / 100);
        }}
      />
      <form
        onsubmit={(event) => {
          event.preventDefault();
          commit(true);
        }}
      >
        <label class="zoom-entry">
          <input
            bind:this={input}
            bind:value={draft}
            inputmode="decimal"
            aria-label="缩放百分比"
            aria-invalid={invalid}
            aria-describedby="zoom-bounds"
            oninput={() => {
              modified = true;
              invalid = false;
            }}
          /><span>%</span>
        </label>
        <span id="zoom-bounds" class:invalid>{invalid ? '请输入 25–400%' : '25–400%'}</span>
        <button
          type="button"
          onclick={() => {
            onfit();
            open = false;
          }}
        >
          适应宽度
        </button>
      </form>
    </div>
  {/if}
</div>
