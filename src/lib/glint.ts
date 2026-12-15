// Only the hovered control needs a light source. Keep pointer updates outside
// Svelte state and off the document/scroll rendering path.
export function glint(node: HTMLElement) {
  const reduce = matchMedia(
    '(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)',
  );
  let frame = 0;
  let x = 0,
    y = 0;
  function move(event: PointerEvent) {
    if (
      node.hasAttribute('data-swift-glass') ||
      reduce.matches ||
      document.documentElement.dataset.glass === 'solid'
    )
      return;
    x = event.clientX;
    y = event.clientY;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const rect = node.getBoundingClientRect();
      node.style.setProperty('--light', `${Math.round(x - rect.left)}px ${Math.round(y - rect.top)}px`);
    });
  }
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    node.style.removeProperty('--light');
  }
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerleave', reset);
  reduce.addEventListener('change', reset);
  return {
    destroy() {
      reset();
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerleave', reset);
      reduce.removeEventListener('change', reset);
    },
  };
}
