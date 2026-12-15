<script lang="ts">
  import type { Divider } from '../lib/state/tiling';

  let { divider, resize }: { divider: Divider; resize: (ratio: number) => void } = $props();
  const horizontal = $derived(divider.split.axis === 'x');
  let drag = $state<number>();
  const value = $derived(Math.min(divider.max, Math.max(divider.min, divider.split.ratio * divider.size)));
  const point = (e: PointerEvent) => (horizontal ? e.clientX : e.clientY);
  function move(pixels: number) {
    resize(Math.max(divider.min, Math.min(divider.max, pixels)) / divider.size);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Keyboard-adjustable window splitter.) -->
<div
  class="tile-divider"
  class:horizontal
  class:dragging={drag !== undefined}
  role="separator"
  aria-label={horizontal ? '调整左右分屏' : '调整上下分屏'}
  aria-orientation={horizontal ? 'vertical' : 'horizontal'}
  aria-valuenow={Math.round((100 * value) / divider.size)}
  tabindex="0"
  style:left={`${divider.x}px`}
  style:top={`${divider.y}px`}
  style:width={`${divider.width}px`}
  style:height={`${divider.height}px`}
  onpointerdown={(e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag = point(e) - value;
  }}
  onpointermove={(e) => {
    if (drag !== undefined) move(point(e) - drag);
  }}
  onlostpointercapture={() => (drag = undefined)}
  ondblclick={() => resize(0.5)}
  onkeydown={(e) => {
    const keys = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (e.key === 'Home') resize(0.5);
    else if (keys.includes(e.key)) move(value + (e.key === keys[0] ? -20 : 20));
    else return;
    e.preventDefault();
  }}
></div>

<style>
  .tile-divider {
    position: absolute;
    z-index: 3;
    cursor: row-resize;
    touch-action: none;
    background: linear-gradient(transparent 2px, var(--mac-hairline) 2px 3px, transparent 3px);
  }
  .horizontal {
    cursor: col-resize;
    background: linear-gradient(90deg, transparent 2px, var(--mac-hairline) 2px 3px, transparent 3px);
  }
  .tile-divider:is(:hover, :focus-visible, .dragging) {
    background: color-mix(in srgb, var(--mac-accent) 60%, transparent);
    border-radius: 4px;
  }
</style>
