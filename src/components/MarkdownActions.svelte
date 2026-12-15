<script lang="ts">
  import type { Snippet } from 'svelte';
  import { openExternal } from '../lib/platform/files';
  import { renderMarkdown } from '../lib/markdown/render';

  let {
    children,
    onpage,
  }: {
    children: Snippet;
    onpage: (page: number, name?: string) => void;
  } = $props();
  let tex = $state(''),
    copied = $state(false),
    error = $state('');
  let dialog: HTMLDialogElement;

  function actions(node: HTMLElement) {
    function activate(e: MouseEvent) {
      const target =
        e.target instanceof Element ? e.target.closest<HTMLElement>('.safe-markdown :is(button,a)') : null;
      if (!target) return;
      e.preventDefault();
      if (target.dataset.page) onpage(Number(target.dataset.page), target.dataset.source || undefined);
      else if (target.dataset.tex) {
        tex = target.dataset.tex;
        copied = false;
        dialog.showModal();
      } else if (target instanceof HTMLAnchorElement && target.href) {
        void openExternal(target.href).catch(() => (error = '无法打开链接。'));
      }
    }
    node.addEventListener('click', activate);
    return { destroy: () => node.removeEventListener('click', activate) };
  }
</script>

<div style="display:contents" use:actions>{@render children()}</div>
{#if error}<small>{error}</small>{/if}
<dialog bind:this={dialog} class="math-popover" aria-label="公式">
  {#if tex}<div>{@html renderMarkdown(`$$${tex}$$`)}</div>{/if}
  <pre>{tex}</pre>
  <button
    onclick={async () => {
      await navigator.clipboard.writeText(tex);
      copied = true;
    }}
  >
    {copied ? '已复制' : '复制 LaTeX'}
  </button>
  <button onclick={() => dialog.close()}>关闭</button>
</dialog>
