<script lang="ts">
  import { shortcut } from '../lib/platform/desktop';
  import { onMount, type Snippet } from 'svelte';
  import { uid, type Attachment } from '../lib/ai/types';
  let {
    documentId,
    rotation,
    hasPdf,
    add,
    notice,
    selection,
    translation,
  }: {
    documentId: string;
    rotation: number;
    hasPdf: boolean;
    add: (item: Attachment, prompt?: string) => void;
    notice: (text: string) => void;
    selection: () => Attachment | undefined;
    translation: Snippet<[string, DOMRect, () => void]>;
  } = $props();
  type Rect = { x: number; y: number; w: number; h: number };
  let quote = $state<{ item: Attachment; box: DOMRect; x: number; y: number } | null>(null);
  let translating = $state(false);
  let region = $state(false),
    rect = $state<Rect>();
  let start: { x: number; y: number; host: HTMLElement } | undefined;

  function dismiss() {
    translating = false;
    quote = null;
  }
  function capture() {
    dismiss();
    const s = window.getSelection();
    if (!s?.rangeCount || s.isCollapsed) return;
    const range = s.getRangeAt(0),
      box = range.getBoundingClientRect();
    const host = range.startContainer.parentElement?.closest<HTMLElement>('.pdf-page');
    const pane = range.startContainer.parentElement?.closest('.reading-pane.active');
    if (!pane || !pane.contains(range.endContainer)) return;
    let item: Attachment | undefined;
    if (host && s.toString().trim()) {
      const page = Number(host.dataset.page);
      item = {
        id: uid(),
        type: 'text',
        name: `文档引用 · 第 ${page} 页`,
        text: s.toString().trim().slice(0, 24000),
        page,
        documentId,
        anchor: { area: area(box, host), rotation },
      };
    } else if (s.anchorNode?.parentElement?.closest('.cm-content,.note-preview')) item = selection();
    if (item)
      quote = {
        item,
        box,
        x: Math.max(8, Math.min(innerWidth - (item.anchor?.from === undefined ? 234 : 368), box.right)),
        y: Math.min(innerHeight - 45, box.bottom + 7),
      };
  }
  function area(box: { x: number; y: number; width: number; height: number }, host: HTMLElement) {
    const p = host.getBoundingClientRect();
    const left = Math.max(p.left, box.x),
      top = Math.max(p.top, box.y);
    const right = Math.min(p.right, box.x + box.width),
      bottom = Math.min(p.bottom, box.y + box.height);
    if (right <= left || bottom <= top) return;
    return [
      (left - p.left) / p.width,
      (top - p.top) / p.height,
      (right - left) / p.width,
      (bottom - top) / p.height,
    ];
  }
  export function attach(prompt = '') {
    if (!quote) capture();
    const item = quote?.item ?? selection();
    if (!item || item.documentId !== documentId) return notice('请先选中文字。');
    add(item, prompt);
    if (hasPdf) window.getSelection()?.removeAllRanges();
    dismiss();
  }
  export function begin() {
    if (!hasPdf) return notice('请先打开 PDF。');
    dismiss();
    region = true;
  }
  function cancel() {
    rect = undefined;
    start = undefined;
    region = false;
  }
  $effect(() => {
    void documentId;
    dismiss();
    cancel();
  });
  function down(e: PointerEvent) {
    const host = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el) => el.matches('.reading-pane.active .pdf-page'));
    if (!(host instanceof HTMLElement)) return;
    start = { x: e.clientX, y: e.clientY, host };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!start) return;
    const box = start.host.getBoundingClientRect();
    const x = Math.max(box.left, Math.min(box.right, e.clientX)),
      y = Math.max(box.top, Math.min(box.bottom, e.clientY));
    rect = {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      w: Math.abs(start.x - x),
      h: Math.abs(start.y - y),
    };
  }
  function up() {
    const r = rect,
      host = start?.host;
    cancel();
    if (!r || !host || r.w < 8 || r.h < 8) return;
    const page = Number(host.dataset.page),
      box = host.getBoundingClientRect(),
      source = host.querySelector<HTMLCanvasElement>('canvas.ready');
    if (!source?.width) return notice('请等页面显示后再框选。');
    const canvas = document.createElement('canvas'),
      ratio = source.width / box.width,
      scale = Math.min(ratio, 2048 / Math.max(r.w, r.h));
    canvas.width = Math.ceil(r.w * scale);
    canvas.height = Math.ceil(r.h * scale);
    canvas
      .getContext('2d')!
      .drawImage(
        source,
        (r.x - box.x) * ratio,
        (r.y - box.y) * ratio,
        r.w * ratio,
        r.h * ratio,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    add({
      id: uid(),
      name: `区域截图 · 第 ${page} 页`,
      type: 'image',
      data: canvas.toDataURL('image/png'),
      page,
      documentId,
      anchor: { rotation, area: area({ x: r.x, y: r.y, width: r.w, height: r.h }, host) },
    });
    canvas.width = canvas.height = 0;
  }
  onMount(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (region || quote)) {
        cancel();
        dismiss();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  });
</script>

<svelte:window
  onpointerup={(e) => {
    if (
      !translating &&
      e.target instanceof Element &&
      e.target.closest('.pdf-page,.cm-content,.note-preview')
    )
      setTimeout(capture, 0);
  }}
  onpointerdown={(e) => {
    if (!(e.target instanceof Element && e.target.closest('.translation'))) dismiss();
  }}
/>
{#if translating && quote?.item.text}
  {@render translation(quote.item.text, quote.box, dismiss)}
{:else if quote && !region}
  <div
    class="quote-to-chat"
    role="group"
    style:left={`${quote.x}px`}
    style:top={`${quote.y}px`}
    onpointerdown={(e) => {
      e.preventDefault();
      e.stopPropagation();
    }}
  >
    <button onclick={() => attach('请解释这段内容。')}>解释</button><button
      onclick={() => (translating = true)}
    >
      翻译
    </button>
    {#if quote.item.anchor?.from !== undefined}
      <button onclick={() => attach('请润色选中文字，只返回替换后的 Markdown。')}>润色</button>
      <button onclick={() => attach('请改写选中文字，只返回替换后的 Markdown。')}>改写</button>
      <button onclick={() => attach('请续写选中文字，保留原文并在其后补充内容，只返回完整 Markdown。')}>
        续写
      </button>
    {/if}
    <button title={shortcut('A', true)} onclick={() => attach()}>添加到对话</button>
  </div>
{/if}
{#if region}
  <div
    class="region-capture"
    role="application"
    tabindex="-1"
    aria-label="框选文档区域，Escape 取消"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={cancel}
  >
    <div class="region-hint">拖动选取区域 · Esc 取消</div>
    {#if rect}<div
        class="region-rectangle"
        style:left={`${rect.x}px`}
        style:top={`${rect.y}px`}
        style:width={`${rect.w}px`}
        style:height={`${rect.h}px`}
      ></div>{/if}
    <button class="region-cancel" onpointerdown={(e) => e.stopPropagation()} onclick={cancel}>取消</button>
  </div>
{/if}
