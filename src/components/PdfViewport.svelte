<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { PDFDocumentProxy } from 'pdfjs-dist';
  import type { Theme } from '../lib/state/theme';
  import { openExternal } from '../lib/platform/files';
  import { wheelScale } from '../lib/state/shortcuts';
  import { readPosition, savePosition, type ReadingPosition } from '../lib/state/history';
  import { anchorAt, clamp, layoutPages, pageAt, pageScrollTop, GAP, INSET } from '../lib/state/layout';
  import type { PageSize, Zoom } from '../lib/state/layout';
  import PdfPage from './PdfPage.svelte';
  import { boundZoom, zoomAnchor, zoomPosition } from '../lib/state/zoom';
  import type { ZoomAnchor } from '../lib/state/zoom';
  let {
    pdf,
    initialSizes,
    initial,
    tiled,
    theme,
    chromeHeight,
    highlightQuery,
    onerror,
  }: {
    pdf: PDFDocumentProxy;
    initialSizes: PageSize[];
    initial?: ReadingPosition;
    tiled: boolean;
    theme: Theme;
    chromeHeight: number;
    highlightQuery: string;
    onerror: (reason: unknown) => void;
  } = $props();
  const restored = untrack(() => initial ?? readPosition(pdf.fingerprints[0] ?? '', pdf.numPages));
  let scroller = $state<HTMLDivElement>();
  let sizes = $state<PageSize[]>(untrack(() => [...initialSizes]));
  let zoom = $state<Zoom>(untrack(() => (tiled ? 'width' : (restored?.zoom ?? 'width'))));
  let rotation = $state(restored?.rotation ?? 0);
  let width = $state(1040);
  let height = $state(780);
  let scrollTop = $state(0);
  let saveTimer: ReturnType<typeof setTimeout>;
  let navigation = $state<ReturnType<typeof anchorAt>[]>([]);
  const pageInset = $derived(chromeHeight + (zoom === 'width' ? 0 : INSET));
  const layouts = $derived(layoutPages(sizes, zoom, width, height, rotation, chromeHeight));
  // Keep the full scroll extent, but mount only the surrounding pages in long documents.
  const firstPage = $derived(layouts.length <= 24 ? 0 : pageAt(layouts, scrollTop - 1000));
  const endPage = $derived(
    layouts.length <= 24 ? layouts.length : pageAt(layouts, scrollTop + height + 1000) + 1,
  );
  const lastLayout = $derived(layouts.at(-1));
  const currentPage = $derived(pageAt(layouts, scrollTop + pageInset) + 1);
  const currentScale = $derived(layouts[currentPage - 1]?.scale ?? 1);
  const contentWidth = $derived(
    zoom === 'width'
      ? width
      : layouts.reduce((widest, page) => Math.max(widest, page.width + INSET * 2), width),
  );
  let zoomFrame = 0;
  let pendingZoom: { scale: number; anchor: ZoomAnchor } | null = null;

  function captureZoom(x = width / 2, y = height / 2) {
    return zoomAnchor(layouts, contentWidth, scroller?.scrollLeft ?? 0, scroller?.scrollTop ?? 0, x, y);
  }

  export function setZoom(scale: number, anchor = captureZoom()) {
    if (!pdf) return;
    pendingZoom = { scale: boundZoom(scale), anchor };
    if (zoomFrame) return;
    const document = pdf;
    zoomFrame = requestAnimationFrame(() => {
      zoomFrame = 0;
      const next = pendingZoom;
      pendingZoom = null;
      if (!next || document !== pdf) return;
      zoom = next.scale;
      void tick().then(() => {
        if (document !== pdf || !scroller) return;
        const position = zoomPosition(layouts, contentWidth, next.anchor);
        scroller.scrollTop = position.top;
        scroller.scrollLeft = position.left;
        scrollTop = scroller.scrollTop;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(remember, 250);
      });
    });
  }

  export function info() {
    return { currentPage, currentScale, rotation, zoom, canGoBack: navigation.length > 0 };
  }
  export function position(): ReadingPosition {
    return { ...readingAnchor(), zoom, rotation };
  }
  export function remember() {
    if (scroller) savePosition(pdf.fingerprints[0] ?? '', position());
  }
  function readingAnchor() {
    return anchorAt(layouts, scroller?.scrollTop ?? 0, pageInset);
  }

  export function restoreAnchor(anchor?: ReturnType<typeof anchorAt> | null) {
    if (!scroller) return;
    const page = anchor && layouts[anchor.page];
    scroller.scrollTop =
      page && anchor.fraction
        ? page.top + page.height * anchor.fraction
        : pageScrollTop(layouts, anchor?.page ?? 0, pageInset);
    scrollTop = scroller.scrollTop;
  }

  function onscroll() {
    if (!scroller) return;
    scrollTop = scroller.scrollTop;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(remember, 250);
  }
  async function changeView(update: () => void) {
    const anchor = readingAnchor();
    update();
    await tick();
    if (scroller && layouts[anchor.page]) {
      restoreAnchor(zoom === 'page' ? { page: anchor.page, fraction: 0 } : anchor);
      scroller.scrollLeft = Math.max(0, (contentWidth - width) / 2);
    }
    remember();
  }

  function sized(number: number, size: PageSize) {
    const previous = sizes[number - 1];
    if (
      !previous ||
      (Math.abs(previous.width - size.width) < 0.01 && Math.abs(previous.height - size.height) < 0.01)
    )
      return;
    void changeView(() => {
      sizes[number - 1] = size;
    });
  }

  export function goTo(page: number, push = false) {
    if (!scroller || !layouts.length || !Number.isFinite(page)) return;
    if (push) navigation.push(readingAnchor());
    const index = clamp(Math.trunc(page) - 1, 0, layouts.length - 1);
    restoreAnchor({ page: index, fraction: 0 });
  }

  export function returnToPosition() {
    const previous = navigation.pop();
    if (previous) restoreAnchor(previous);
  }

  export async function followLink(destination: unknown, url?: string) {
    try {
      if (url) {
        await openExternal(url);
        return;
      }
      const document = pdf;
      if (!document || !destination) return;
      const resolved =
        typeof destination === 'string' ? await document.getDestination(destination) : destination;
      if (!Array.isArray(resolved) || !resolved.length) return;
      const reference = resolved[0];
      const index = typeof reference === 'number' ? reference : await document.getPageIndex(reference);
      if (document !== pdf) return;
      goTo(index + 1, true);
    } catch (reason) {
      onerror(reason);
    }
  }

  export async function action(name: string) {
    if (name === 'zoom-in')
      await changeView(() => {
        zoom = clamp(currentScale * 1.15, 0.25, 4);
      });
    if (name === 'zoom-out')
      await changeView(() => {
        zoom = clamp(currentScale / 1.15, 0.25, 4);
      });
    if (name === 'fit-width')
      await changeView(() => {
        zoom = 'width';
      });
    if (name === 'fit-page')
      await changeView(() => {
        zoom = 'page';
      });
    if (name === 'actual-size')
      await changeView(() => {
        zoom = 1;
      });
    if (name === 'rotate')
      await changeView(() => {
        rotation = (rotation + 90) % 360;
      });
  }
  onMount(() => {
    const scroll = scroller;
    if (!scroll) return;
    width = scroll.clientWidth || width;
    height = scroll.clientHeight || height;
    void tick().then(() => restoreAnchor(restored));
    let resizeFrame = 0;
    const resize = new ResizeObserver(([entry]) => {
      const nextWidth = entry.contentRect.width;
      const nextHeight = entry.contentRect.height;
      cancelAnimationFrame(resizeFrame);
      // Update layout outside ResizeObserver delivery to avoid WebKit's loop guard.
      resizeFrame = requestAnimationFrame(() => {
        if (
          nextWidth < 1 ||
          nextHeight < 1 ||
          (Math.abs(width - nextWidth) < 0.5 && Math.abs(height - nextHeight) < 0.5)
        )
          return;
        // The toolbar and tabs can resize the viewport as a document opens.
        // Keep the gap above a page instead of snapping it to the top edge.
        const anchor = readingAnchor();
        const gap = Math.max(0, (layouts[anchor.page]?.top ?? 0) - scroll.scrollTop);
        // A fixed magnification chosen for a wider pane can crop both margins.
        if (tiled && typeof zoom === 'number' && Math.abs(width - nextWidth) >= 0.5) zoom = 'width';
        width = nextWidth;
        height = nextHeight;
        void tick().then(() => {
          const page = layouts[anchor.page];
          if (!page) return;
          scroll.scrollTop = Math.max(
            pageScrollTop(layouts, anchor.page, pageInset),
            page.top + page.height * anchor.fraction - gap,
          );
          scrollTop = scroll.scrollTop;
        });
      });
    });
    resize.observe(scroll);
    // Coalesce high-frequency events and keep the point beneath the fingers/mouse
    // fixed. A native WebKit gesture wins over its duplicate Ctrl+wheel stream.
    let gestureActive = false;
    let wheelSession: { anchor: ZoomAnchor; time: number; x: number; y: number } | null = null;
    const eventPoint = (event: { clientX?: number; clientY?: number }) => {
      const rect = scroll.getBoundingClientRect();
      return {
        x: clamp((event.clientX ?? rect.left + width / 2) - rect.left, 0, width),
        y: clamp((event.clientY ?? rect.top + height / 2) - rect.top, 0, height),
      };
    };
    const wheel = (event: WheelEvent) => {
      if (!pdf || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (gestureActive) return;
      const point = eventPoint(event);
      const now = performance.now();
      if (
        !wheelSession ||
        now - wheelSession.time > 180 ||
        Math.hypot(point.x - wheelSession.x, point.y - wheelSession.y) > 4
      ) {
        wheelSession = { anchor: captureZoom(point.x, point.y), time: now, ...point };
      }
      wheelSession.time = now;
      setZoom(
        (pendingZoom?.scale ?? currentScale) *
          wheelScale(event.deltaY, event.deltaMode, event.ctrlKey && !event.metaKey && event.deltaMode === 0),
        wheelSession.anchor,
      );
    };
    let gestureBase = 1;
    let gestureAnchor: ZoomAnchor;
    const gestureStart = (event: Event) => {
      if (!pdf) return;
      event.preventDefault();
      gestureActive = true;
      wheelSession = null;
      gestureBase = pendingZoom?.scale ?? currentScale;
      const point = eventPoint(event as Event & { clientX?: number; clientY?: number });
      gestureAnchor = captureZoom(point.x, point.y);
    };
    const gestureChange = (event: Event) => {
      if (!pdf) return;
      event.preventDefault();
      if (!gestureActive) gestureStart(event);
      const scale = (event as Event & { scale: number }).scale;
      if (Number.isFinite(scale) && scale > 0) setZoom(gestureBase * scale, gestureAnchor);
    };
    const gestureEnd = (event: Event) => {
      if (gestureActive) event.preventDefault();
      gestureActive = false;
      wheelSession = null;
    };
    scroll.addEventListener('wheel', wheel, { passive: false });
    scroll.addEventListener('gesturestart', gestureStart, { passive: false });
    scroll.addEventListener('gesturechange', gestureChange, { passive: false });
    scroll.addEventListener('gestureend', gestureEnd, { passive: false });
    return () => {
      resize.disconnect();
      cancelAnimationFrame(resizeFrame);
      cancelAnimationFrame(zoomFrame);
      clearTimeout(saveTimer);
      scroll.removeEventListener('wheel', wheel);
      scroll.removeEventListener('gesturestart', gestureStart);
      scroll.removeEventListener('gesturechange', gestureChange);
      scroll.removeEventListener('gestureend', gestureEnd);
    };
  });
</script>

<div class="reader-scroll" bind:this={scroller} {onscroll} aria-label="PDF 阅读区域" tabindex="-1">
  {#if pdf && scroller && lastLayout}
    <div
      class="document"
      style:width={`${contentWidth}px`}
      style:height={`${lastLayout.top + lastLayout.height + 32}px`}
      style:padding-top={`${layouts[firstPage].top}px`}
      style:gap={`${GAP}px`}
    >
      {#each layouts.slice(firstPage, endPage) as layout, index (`${pdf.fingerprints[0]}-${firstPage + index}`)}
        <PdfPage
          {pdf}
          {theme}
          number={firstPage + index + 1}
          {layout}
          {rotation}
          root={scroller}
          onsized={sized}
          onlink={followLink}
          {onerror}
          {highlightQuery}
        />
      {/each}
    </div>
  {/if}
</div>
