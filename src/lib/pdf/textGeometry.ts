import { findTextMatches } from './text';

export type TextRect = { left: number; top: number; width: number; height: number };

// Browser Range rectangles include font ascent/descent leading (54px for a
// 39px text run in Chromium). Clip each fragment to its own positioned text run,
// not the union of a multi-line selection or the rotated text-layer rectangle.
export function rangeRects(range: Range, spans: readonly HTMLElement[], page: HTMLElement): TextRect[] {
  const origin = page.getBoundingClientRect();
  const result: TextRect[] = [];
  for (const span of spans) {
    if (!span.textContent || !range.intersectsNode(span)) continue;
    const part = document.createRange();
    part.selectNodeContents(span);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
      part.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0)
      part.setEnd(range.endContainer, range.endOffset);
    if (part.collapsed) continue;
    const bounds = span.getBoundingClientRect();
    for (const rect of part.getClientRects()) {
      const left = Math.max(rect.left, bounds.left),
        top = Math.max(rect.top, bounds.top);
      const right = Math.min(rect.right, bounds.right),
        bottom = Math.min(rect.bottom, bounds.bottom);
      if (right > left && bottom > top)
        result.push({
          left: left - origin.left,
          top: top - origin.top,
          width: right - left,
          height: bottom - top,
        });
    }
  }
  return result;
}

export function searchRects(spans: readonly HTMLElement[], query: string, page: HTMLElement): TextRect[] {
  let content = '';
  const fragments = spans
    .filter((span) => span.firstChild?.nodeType === Node.TEXT_NODE)
    .map((span) => {
      const start = content.length;
      content += span.textContent;
      const end = content.length;
      if (span.nextSibling instanceof HTMLBRElement) content += '\n';
      return { span, start, end };
    });
  const rects: TextRect[] = [];
  for (const match of findTextMatches(content, query)) {
    for (const { span, start, end } of fragments) {
      if (match.start >= end || match.end <= start) continue;
      const range = document.createRange();
      range.setStart(span.firstChild!, Math.max(0, match.start - start));
      range.setEnd(span.firstChild!, Math.min(end, match.end) - start);
      rects.push(...rangeRects(range, [span], page));
    }
  }
  return rects;
}

export function observeSelection(
  page: HTMLElement,
  spans: readonly HTMLElement[],
  update: (rects: TextRect[]) => void,
): () => void {
  let frame = 0;
  const measure = () => {
    frame = 0;
    const selection = document.getSelection();
    const rects: TextRect[] = [];
    if (selection && !selection.isCollapsed) {
      for (let index = 0; index < selection.rangeCount; index++)
        rects.push(...rangeRects(selection.getRangeAt(index), spans, page));
    }
    update(rects);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };
  document.addEventListener('selectionchange', schedule);
  schedule();
  return () => {
    document.removeEventListener('selectionchange', schedule);
    cancelAnimationFrame(frame);
    update([]);
  };
}

// Selection-tail technique adapted from Mozilla's PDF.js TextLayerBuilder,
// Apache-2.0. Absolute text runs have no normal line boxes: dragging into a
// line's right-hand whitespace can otherwise select words from the NEXT line.
// Keep native selection/clipboard behavior; change only its empty boundary.
export function guardSelection(layer: HTMLElement): () => void {
  const tail = document.createElement('div');
  tail.className = 'endOfContent';
  layer.append(tail);
  let dragging = false;
  let previous: Range | null = null;
  const reset = () => {
    dragging = false;
    previous = null;
    layer.append(tail);
    tail.style.width = tail.style.height = tail.style.userSelect = '';
    layer.classList.remove('selecting');
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    dragging = true;
    layer.classList.add('selecting');
  };
  const finish = (event: PointerEvent) => {
    if (!dragging) return;
    const selection = document.getSelection();
    const node = selection?.focusNode;
    // WebKit can leave the caret at the last sampled pointer move, dropping
    // the final letters when the pointer is released in blank space.
    if (selection && !selection.isCollapsed && node instanceof Text && layer.contains(node)) {
      const span = node.parentElement!;
      const box = span.getBoundingClientRect();
      if (
        event.clientX >= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom &&
        !Number(layer.dataset.mainRotation) &&
        span.dir !== 'rtl' &&
        selection.focusOffset < node.length &&
        selection.getRangeAt(0).endContainer === node &&
        selection.focusOffset === selection.getRangeAt(0).endOffset
      ) {
        selection.extend(node, node.length);
      }
    }
    reset();
  };
  const change = () => {
    const selection = document.getSelection();
    if (!dragging || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!range.intersectsNode(layer)) return;
    const start =
      previous &&
      (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
    let anchor: Node | null = start ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!start && range.endOffset === 0) {
      while (anchor && anchor !== layer && !anchor.previousSibling) anchor = anchor.parentNode;
      if (anchor !== layer) anchor = anchor?.previousSibling ?? null;
    }
    if (anchor instanceof HTMLElement && anchor !== tail && anchor.closest('.textLayer') === layer) {
      tail.style.width = layer.style.width;
      tail.style.height = layer.style.height;
      tail.style.userSelect = 'text';
      anchor.parentNode!.insertBefore(tail, start ? anchor : anchor.nextSibling);
    }
    previous = range.cloneRange();
  };
  layer.addEventListener('pointerdown', down);
  document.addEventListener('pointerup', finish);
  document.addEventListener('pointercancel', reset);
  window.addEventListener('blur', reset);
  document.addEventListener('selectionchange', change);
  return () => {
    layer.removeEventListener('pointerdown', down);
    document.removeEventListener('pointerup', finish);
    document.removeEventListener('pointercancel', reset);
    window.removeEventListener('blur', reset);
    document.removeEventListener('selectionchange', change);
    layer.classList.remove('selecting');
    tail.remove();
  };
}
