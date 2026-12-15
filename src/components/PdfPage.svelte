<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { TextLayer } from '../lib/pdf/engine';
  import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
  import type { PageLayout, PageSize } from '../lib/state/layout';
  import { observeSelection, searchRects, guardSelection } from '../lib/pdf/textGeometry';
  import type { TextRect } from '../lib/pdf/textGeometry';
  import type { Theme } from '../lib/state/theme';
  import { renderContext } from '../lib/pdf/nightColors';
  import '../text-layer.css';

  let {
    pdf,
    number,
    layout,
    rotation,
    root,
    onsized,
    onlink,
    onerror,
    highlightQuery = '',
    theme,
  }: {
    pdf: PDFDocumentProxy;
    number: number;
    layout: PageLayout;
    rotation: number;
    root: HTMLElement;
    onsized: (number: number, size: PageSize) => void;
    onlink: (destination: unknown, url?: string) => void;
    onerror: (error: unknown) => void;
    highlightQuery?: string;
    theme: Theme;
  } = $props();
  let host: HTMLElement;
  let canvas: HTMLCanvasElement;
  let textHost: HTMLDivElement;
  let near = $state(false);
  let ready = $state(false);
  let paintedTheme: Theme | undefined;
  let links = $state<
    { left: number; top: number; width: number; height: number; url?: string; dest?: unknown }[]
  >([]);
  let generation = 0;
  let textVersion = $state(0);
  let textSpans: HTMLElement[] = [];
  let highlights = $state<TextRect[]>([]);
  let selectionRects = $state<TextRect[]>([]);

  $effect(() => {
    const query = highlightQuery.trim();
    const version = textVersion;
    highlights = [];
    if (!query || !version || !textHost || !near) return;
    highlights = searchRects(textSpans, query, host);
  });

  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        near = entry.isIntersecting;
      },
      { root, rootMargin: '500px 0px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  });

  $effect(() => {
    const visible = near;
    const scale = layout.scale;
    const turn = rotation;
    const document = pdf;
    const colors = theme;
    const current = ++generation;
    let render: RenderTask | undefined;
    let text: TextLayer | undefined;
    let stopSelection: (() => void) | undefined;
    let cancelled = false;
    textVersion = 0;
    textSpans = [];
    if (!visible) {
      ready = false;
      links = [];
      if (canvas?.width) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.dispatchEvent(new Event('paperpaint', { bubbles: true }));
      }
      textHost?.replaceChildren();
      return;
    }
    const renderPage = async () => {
      const { TextLayer } = await import('../lib/pdf/engine');
      const page = await document.getPage(number);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      onsized(number, { width: base.width, height: base.height });
      const viewport = page.getViewport({ scale, rotation: (page.rotate + turn) % 360 });
      const density = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(8_000_000 / (viewport.width * viewport.height)),
      );
      const buffer = window.document.createElement('canvas');
      buffer.width = Math.ceil(viewport.width * density);
      buffer.height = Math.ceil(viewport.height * density);
      render = page.render({
        canvas: buffer,
        canvasContext: renderContext(buffer, colors),
        viewport,
        transform: [density, 0, 0, density, 0, 0],
      });
      try {
        await render.promise;
        if (cancelled || current !== generation) return;
        canvas.width = buffer.width;
        canvas.height = buffer.height;
        canvas.getContext('2d')!.drawImage(buffer, 0, 0);
      } finally {
        buffer.width = 0;
      }
      paintedTheme = colors;
      canvas.dispatchEvent(new Event('paperpaint', { bubbles: true }));
      ready = true;
      textHost.replaceChildren();
      textHost.style.setProperty('--scale-factor', String(viewport.scale));
      textHost.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit));
      // Never inherit the Chinese UI's language: generic DOM fonts must match
      // the language-specific canvas PDF.js uses to measure each text run.
      textHost.lang = '';
      let firstChunk = true;
      const content = page.streamTextContent().pipeThrough(
        new TransformStream({
          transform(chunk, controller) {
            // PDF.js chooses its measurement canvas on the first chunk. Later
            // stream chunks must not change the DOM's font-language metrics.
            if (firstChunk && !cancelled && current === generation) textHost.lang = chunk.lang ?? '';
            firstChunk = false;
            controller.enqueue(chunk);
          },
        }),
      );
      text = new TextLayer({ textContentSource: content, container: textHost, viewport });
      // Our canvas uses the exact viewport, not PDFViewer's whole-pixel rounding.
      textHost.style.width = `${viewport.rotation % 180 ? viewport.height : viewport.width}px`;
      textHost.style.height = `${viewport.rotation % 180 ? viewport.width : viewport.height}px`;
      await text.render();
      if (cancelled || current !== generation) return;
      textSpans = text.textDivs;
      const stopGuard = guardSelection(textHost);
      const stopObserver = observeSelection(host, textSpans, (rects) => {
        selectionRects = rects;
      });
      stopSelection = () => {
        stopGuard();
        stopObserver();
      };
      textVersion++;
      const annotations = await page.getAnnotations({ intent: 'display' });
      if (cancelled || current !== generation) return;
      links = annotations
        .filter((annotation) => annotation.subtype === 'Link' && (annotation.url || annotation.dest))
        .map((annotation) => {
          const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]);
          const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]);
          return {
            left: Math.min(x1, x2),
            top: Math.min(y1, y2),
            width: Math.abs(x2 - x1),
            height: Math.abs(y2 - y1),
            url: annotation.url,
            dest: annotation.dest,
          };
        });
    };
    // CSS immediately scales the previous bitmap while a continuous gesture is
    // moving. Rasterize once it settles instead of cancelling 60 full paints/s.
    const timer = setTimeout(
      () => {
        void renderPage().catch((error) => {
          if (!cancelled && error?.name !== 'RenderingCancelledException' && error?.name !== 'AbortException')
            onerror(error);
        });
      },
      untrack(() => ready) && paintedTheme === colors ? 80 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
      render?.cancel();
      text?.cancel();
      stopSelection?.();
      textHost?.replaceChildren();
    };
  });
</script>

<section
  class="pdf-page"
  bind:this={host}
  style:width={`${layout.width}px`}
  style:height={`${layout.height}px`}
  data-page={number}
  data-rotation={rotation}
  aria-label={`第 ${number} 页`}
>
  <canvas bind:this={canvas} class:ready aria-hidden="true"></canvas>
  <div class="search-highlights" aria-hidden="true">
    {#each highlights as hit}<span
        style:left={`${hit.left}px`}
        style:top={`${hit.top}px`}
        style:width={`${hit.width}px`}
        style:height={`${hit.height}px`}
      ></span>{/each}
  </div>
  <div class="selection-highlights" aria-hidden="true">
    {#each selectionRects as hit}<span
        style:left={`${hit.left}px`}
        style:top={`${hit.top}px`}
        style:width={`${hit.width}px`}
        style:height={`${hit.height}px`}
      ></span>{/each}
  </div>
  <div class="textLayer" bind:this={textHost}></div>
  <div class="link-layer">
    {#each links as link}
      <a
        href={link.url ?? '#'}
        aria-label={link.url ?? '跳转到文档内链接'}
        title={link.url}
        style:left={`${link.left}px`}
        style:top={`${link.top}px`}
        style:width={`${link.width}px`}
        style:height={`${link.height}px`}
        onclick={(event) => {
          event.preventDefault();
          onlink(link.dest, link.url);
        }}
      ></a>
    {/each}
  </div>
</section>
