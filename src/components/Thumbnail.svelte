<script lang="ts">
  import { onMount } from 'svelte';
  import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
  import { thumbnailQueue } from '../lib/pdf/thumbnailQueue';
  import { renderContext } from '../lib/pdf/nightColors';
  import type { Theme } from '../lib/state/theme';

  let {
    pdf,
    number,
    rotation,
    root,
    selected,
    onselect,
    theme,
  }: {
    pdf: PDFDocumentProxy;
    number: number;
    rotation: number;
    root: HTMLElement;
    selected: boolean;
    onselect: () => void;
    theme: Theme;
  } = $props();
  let host: HTMLButtonElement;
  let canvas: HTMLCanvasElement;
  let near = $state(false);
  let ready = $state(false);
  let failed = $state(false);
  let aspect = $state(612 / 792);

  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        near = entry.isIntersecting;
      },
      { root, rootMargin: '240px 0px' },
    );
    observer.observe(host);
    if (selected) host.scrollIntoView({ block: 'nearest' });
    return () => observer.disconnect();
  });

  $effect(() => {
    if (selected && host) host.scrollIntoView({ block: 'nearest' });
  });

  $effect(() => {
    const visible = near;
    const document = pdf;
    const turn = rotation;
    const colors = theme;
    let cancelled = false;
    let task: RenderTask | undefined;
    ready = false;
    failed = false;
    if (!visible) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    void thumbnailQueue
      .run(
        async () => {
          const page = await document.getPage(number);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1, rotation: (page.rotate + turn) % 360 });
          aspect = base.width / base.height;
          const viewport = page.getViewport({
            scale: 136 / base.width,
            rotation: (page.rotate + turn) % 360,
          });
          const density = Math.min(window.devicePixelRatio || 1, 2);
          const buffer = window.document.createElement('canvas');
          buffer.width = Math.ceil(viewport.width * density);
          buffer.height = Math.ceil(viewport.height * density);
          try {
            task = page.render({
              canvas: buffer,
              canvasContext: renderContext(buffer, colors),
              viewport,
              transform: [density, 0, 0, density, 0, 0],
            });
            await task.promise;
            if (cancelled) return;
            canvas.width = buffer.width;
            canvas.height = buffer.height;
            canvas.getContext('2d')!.drawImage(buffer, 0, 0);
            ready = true;
          } finally {
            buffer.width = 0;
          }
        },
        () => cancelled,
      )
      .catch((error) => {
        if (!cancelled && error?.name !== 'RenderingCancelledException' && error?.name !== 'AbortException')
          failed = true;
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  });
</script>

<button
  class="thumbnail"
  class:selected
  aria-label={`转到第 ${number} 页`}
  aria-current={selected ? 'page' : undefined}
  bind:this={host}
  onclick={onselect}
>
  <span class="thumbnail-sheet" style:aspect-ratio={aspect}>
    <canvas bind:this={canvas} class:ready aria-hidden="true"></canvas>{#if failed}<span>无法预览</span>{/if}
  </span>
  <span class="thumbnail-number">{number}</span>
</button>
