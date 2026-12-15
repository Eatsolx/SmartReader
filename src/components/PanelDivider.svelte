<script lang="ts">
  let {
    side,
    width,
    onresize,
  }: { side: 'left' | 'right'; width: number; onresize: (width: number) => void } = $props();
  let start: { x: number; width: number; id: number } | null = null;
  const min = $derived(side === 'left' ? 180 : 300),
    max = $derived(side === 'left' ? 380 : 680);
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    start = { x: e.clientX, width, id: e.pointerId };
    e.currentTarget instanceof Element && e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (start && e.pointerId === start.id)
      onresize(start.width + (e.clientX - start.x) * (side === 'left' ? 1 : -1));
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Focusable adjustable separator follows the WAI-ARIA Window Splitter pattern.) -->
<div
  class="panel-divider {side}-divider"
  role="separator"
  aria-label={side === 'left' ? '调整导航侧栏宽度' : '调整对话侧栏宽度'}
  aria-orientation="vertical"
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={Math.round(width)}
  tabindex="0"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={() => (start = null)}
  onpointercancel={() => (start = null)}
  onlostpointercapture={() => (start = null)}
  onkeydown={(e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      onresize(
        width + (e.key === 'ArrowRight' ? 1 : -1) * (side === 'left' ? 1 : -1) * (e.shiftKey ? 40 : 12),
      );
    }
    if (e.key === 'Home') {
      e.preventDefault();
      onresize(min);
    }
    if (e.key === 'End') {
      e.preventDefault();
      onresize(max);
    }
  }}
></div>
