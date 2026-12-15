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
  title="拖动调整大小，双击平分"
  aria-orientation={horizontal ? 'vertical' : 'horizontal'}
  aria-valuemin={Math.round((100 * divider.min) / divider.size)}
  aria-valuemax={Math.round((100 * divider.max) / divider.size)}
  aria-valuenow={Math.round((100 * value) / divider.size)}
  tabindex="0"
  style:left={`${divider.x}px`}
  style:top={`${divider.y}px`}
  style:width={`${divider.width}px`}
  style:height={`${divider.height}px`}
  onpointerdown={(e) => {
    if (e.button !== 0 || !e.isPrimary) return;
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
    display: grid;
    place-items: center;
    user-select: none;
    background: var(--well);
    --grip: color-mix(in srgb, var(--muted) 55%, transparent);
  }
  /* The transparent grab area straddles the seam, leaving the paper edge intact. */
  .tile-divider::before {
    content: '';
    position: absolute;
    inset: -5px 0;
  }
  .tile-divider::after {
    content: '';
    height: 3px;
    width: 32px;
    border-radius: 3px;
    background: var(--grip);
  }
  .horizontal {
    cursor: col-resize;
  }
  .horizontal::before {
    inset: 0 -5px;
  }
  .horizontal::after {
    height: 32px;
    width: 3px;
  }
  .tile-divider:is(:hover, :focus-visible, .dragging) {
    --grip: var(--mac-accent);
    background: color-mix(in srgb, var(--mac-accent) 24%, transparent);
  }
</style>
