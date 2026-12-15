<script lang="ts">
  import { untrack } from 'svelte';
  import { translate } from '../lib/ai/translate';
  import type { Provider } from '../lib/ai/types';
  import Icon from './Icon.svelte';

  let {
    text,
    box,
    provider,
    allowed,
    approve,
    configure,
    close,
  }: {
    text: string;
    box: DOMRect;
    provider?: Provider;
    allowed: boolean;
    approve: () => Promise<void>;
    configure: () => void;
    close: () => void;
  } = $props();

  const languages = ['简体中文', '繁體中文', '英语', '日语', '韩语', '法语', '德语', '西班牙语'];
  let language = $state(
    untrack(() =>
      (text.match(/\p{Script=Han}/gu)?.length ?? 0) > text.trim().length / 3 ? '英语' : '简体中文',
    ),
  );
  let width = $state(innerWidth),
    height = $state(innerHeight);
  const above = $derived(height - box.bottom < 260 && box.top > height - box.bottom);
  const space = $derived(above ? box.top : height - box.bottom);
  const offset = $derived(Math.min(height - 176, Math.max(8, height - space + 8)));
  let result = $state(''),
    error = $state(''),
    busy = $state(false),
    retry = $state(0);
  let copied = $state(false);

  $effect(() => {
    const p = provider;
    if (!p?.model || !allowed) return;
    void retry;
    const controller = new AbortController();
    const { signal } = controller;
    busy = true;
    copied = false;
    error = result = '';
    void translate(p, text, language, signal, (value) => {
      if (!signal.aborted) result = value;
    })
      .catch((e) => {
        if (!signal.aborted) error = e instanceof Error ? e.message : String(e);
      })
      .finally(() => {
        if (!signal.aborted) busy = false;
      });
    return () => controller.abort();
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(result);
      copied = true;
    } catch {
      error = '请选中译文手动复制。';
    }
  }
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />
<div
  role="dialog"
  aria-label="划词翻译"
  class="translation"
  style:left={`${Math.max(8, Math.min(width - 388, box.left + box.width / 2 - 190))}px`}
  style:top={above ? 'auto' : `${offset}px`}
  style:bottom={above ? `${offset}px` : 'auto'}
  style:max-height={`${Math.min(360, height - offset - 8)}px`}
>
  <header>
    译为
    <select aria-label="翻译目标语言" bind:value={language}>
      {#each languages as lang}<option>{lang}</option>{/each}
    </select>
    <span title={provider?.name}>{provider?.model ?? ''}</span>
    {#if result && !busy}
      <button aria-label="复制译文" title={copied ? '已复制' : '复制译文'} onclick={copy}>
        <Icon name={copied ? 'check' : 'copy'} />
      </button>
    {/if}
    <button aria-label="关闭翻译" title="关闭翻译" onclick={close}><Icon name="close" /></button>
  </header>
  <div class="translation-body">
    {#if !provider || !provider.model}
      <button onclick={configure}>配置翻译模型…</button>
    {:else if !allowed}
      仅将选中文字发送至 {provider.baseUrl}。
      <button onclick={() => approve().catch((e) => (error = String(e)))}>同意并翻译</button>
    {:else if result}
      <div class="translation-text" dir="auto">{result}</div>
    {:else if busy}
      <span role="status">正在翻译…</span>
    {/if}
    {#if error}
      <div role="alert" class="ai-error">{error}</div>
      {#if allowed}<button onclick={() => retry++}>重试</button>{/if}
    {/if}
  </div>
</div>

<style>
  .translation {
    position: fixed;
    z-index: 46;
    width: min(380px, calc(100vw - 16px));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--surface);
    color: var(--text);
    box-shadow:
      0 10px 36px #0002,
      0 2px 6px #0001;
  }
  header {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 7px 8px 7px 15px;
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: 12px;
  }
  header span {
    flex: 1;
    text-align: right;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
    margin: 0 5px;
  }
  select,
  button {
    font: inherit;
    border: 0;
    background: transparent;
    color: var(--mac-accent);
    border-radius: 6px;
    padding: 4px;
  }
  header button {
    display: grid;
    color: var(--muted);
  }
  button:hover,
  select:hover {
    background: var(--hover);
  }
  .translation-body {
    padding: 12px 15px 15px;
    overflow: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
    font-size: 13px;
    line-height: 1.65;
  }
  .translation-text {
    white-space: pre-wrap;
    user-select: text;
    font-size: 15px;
  }
</style>
