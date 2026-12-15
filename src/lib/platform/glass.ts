import { invoke, isTauri } from '@tauri-apps/api/core';
import { paintLenses } from '../pdf/refraction';
import { mac } from './desktop';

const symbols: Record<string, string> = {
  sidebar: 'sidebar.left',
  library: 'books.vertical',
  open: 'folder',
  newDocument: 'square.and.pencil',
  settings: 'gearshape',
  sun: 'sun.max',
  moon: 'moon',
  zoomIn: 'plus.magnifyingglass',
  zoomOut: 'minus.magnifyingglass',
  rotate: 'rotate.right',
  note: 'note.text',
  eye: 'eye',
  info: 'info.circle',
  search: 'magnifyingglass',
  chat: 'bubble.left',
  focus: 'viewfinder',
  split: 'rectangle.split.2x1',
  more: 'ellipsis',
  back: 'arrow.left',
  plus: 'plus',
  minus: 'minus',
  photo: 'photo',
  down: 'chevron.down',
  undo: 'arrow.uturn.backward',
  redo: 'arrow.uturn.forward',
};
const controls =
  '.workspace-actions,.toolbar,.note-tools,.library-main-actions,.sidebar-tabs,.chat-mode,.quote-to-chat';
const blockers =
  'dialog[open],.dialog-shade,.loading-card,.region-capture,.drop-indicator,.translation,.pane-picker,.split-menu:popover-open';
const itemSelector =
  ':scope > button,:scope > .tool-gap,:scope > .toolbar-divider,:scope > .page-control,:scope > .zoom-control > button,:scope > .library-import-wrap > button';

function box(rect: DOMRect, left = 0, top = 0) {
  const { width, height } = rect;
  return { x: rect.x - left + width / 2, y: rect.y - top + height / 2, width, height };
}

// Never hide an editable field, keyboard focus ring or a control we cannot
// represent. A native sibling cannot be half-covered by a WebKit popover.
function describe(node: HTMLElement, id: number) {
  if (node.querySelector(':focus-visible,input:focus')) return;
  const rect = node.getBoundingClientRect();
  const items = [];
  for (const child of node.querySelectorAll<HTMLElement>(itemSelector)) {
    const bounds = child.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const center = box(bounds);
    if (!node.contains(document.elementFromPoint(center.x, center.y))) return;
    const icon = child.querySelector('svg')?.dataset.icon;
    const divider = child.matches('.tool-gap,.toolbar-divider');
    const symbol = divider ? 'divider' : icon ? symbols[icon] : '';
    const field = child.querySelector('input');
    const text = (field ? `${field.value}  ` : '') + (child.textContent ?? '').trim();
    if (!symbol && !text) return;
    items.push({
      box: box(bounds, rect.left, rect.top),
      text,
      symbol,
      selected: child.matches('[aria-pressed=true],[aria-selected=true]'),
      disabled: child.matches(':disabled'),
      pressed: child.matches(':enabled:active'),
      hovered: child.matches('button:hover'),
    });
  }
  if (items.length) return { id, items, box: box(rect), segmented: node.matches('.chat-mode,.sidebar-tabs') };
}

export function installGlass() {
  // System-framed desktops use the CSS material without reading back PDF pixels on scroll.
  if (isTauri() && !mac) return;
  const root = document.documentElement;
  const reduce = matchMedia(
    '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)',
  );
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const ids = new Map<HTMLElement, number>();
  let nextId = 0;
  const backdrop = isTauri() && mac;
  let native = backdrop;
  let lastScene = '';
  let frame = 0;
  let version = 0;
  const resize = new ResizeObserver(schedule);
  // Moving a panel divider shifts controls even if the controls retain their sizes.
  for (const el of document.querySelectorAll('main,.reader-scroll')) resize.observe(el);

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  async function update() {
    frame = 0;
    const translucent = root.dataset.glass !== 'solid' && !reduce.matches;
    root.toggleAttribute('data-window-backdrop', backdrop && translucent);
    const enabled = translucent && !document.querySelector(blockers);
    const clear = root.dataset.glass === 'clear';
    const visible: HTMLElement[] = [];
    for (const el of ids.keys()) {
      if (!el.isConnected) {
        resize.unobserve(el);
        ids.delete(el);
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>(controls)) {
      if (!ids.has(el)) {
        ids.set(el, ++nextId);
        resize.observe(el);
      }
      if (!enabled || el.closest('[inert],[hidden]') || !el.offsetWidth) continue;
      const style = getComputedStyle(el);
      if (style.pointerEvents !== 'none' && style.visibility === 'visible') visible.push(el);
    }
    if (!native) {
      paintLenses(
        document.querySelector('.reading-workspace:not(.tiled,.library-active) .reader-scroll')
          ? visible
          : [],
        clear,
      );
      return;
    }
    const groups = visible.map((el) => describe(el, ids.get(el)!)).filter((group) => group !== undefined);
    const scene = JSON.stringify({
      groups,
      clear,
      dark: root.dataset.theme === 'dark',
      reducedMotion: motion.matches,
    });
    if (scene === lastScene) return;
    lastScene = scene;
    const request = ++version;
    const accepted = await invoke<boolean>('update_glass', { scene }).catch(() => false);
    if (request !== version) return;
    for (const [el, id] of ids) {
      el.toggleAttribute('data-swift-glass', accepted && groups.some((g) => g.id === id));
    }
    if (!accepted) {
      native = false;
      schedule();
    }
  }

  // Keep scroll and PDF rasterization out of the native path. WebKit and
  // SwiftUI composite together; send only changes to the controls themselves.
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const el = record.target instanceof Element ? record.target : record.target.parentElement;
      if (!el || el.closest('.pdf-page,.cm-content,.chat-message')) continue;
      if (
        el === root ||
        el.closest(controls) ||
        el.matches('.workspace-chrome,.reading-workspace,.toolbar-zone,.library-page,dialog,main') ||
        record.type === 'childList'
      ) {
        schedule();
        return;
      }
    }
  });
  observer.observe(root, {
    subtree: true,
    attributes: true,
    childList: true,
    characterData: true,
    attributeFilter: [
      'class',
      'open',
      'hidden',
      'disabled',
      'aria-selected',
      'aria-pressed',
      'data-theme',
      'data-glass',
      'data-icon',
    ],
  });
  for (const event of [
    'pointerover',
    'pointerout',
    'pointerdown',
    'pointerup',
    'pointercancel',
    'focusin',
    'focusout',
    'transitionend',
  ]) {
    document.addEventListener(
      event,
      (e) => {
        if (native && e.target instanceof Element && e.target.closest(controls)) schedule();
      },
      true,
    );
  }
  document.addEventListener(
    'scroll',
    (e) => {
      if (
        e.target instanceof Element &&
        (!native || !e.target.matches('.reader-scroll')) &&
        e.target.matches('.reader-scroll,.library-content,.library-list-heading,.chat-compose')
      )
        schedule();
    },
    true,
  );
  window.addEventListener('resize', schedule);
  document.addEventListener('paperpaint', () => {
    if (!native) schedule();
  });
  reduce.addEventListener('change', schedule);
  motion.addEventListener('change', schedule);
  schedule();
}
