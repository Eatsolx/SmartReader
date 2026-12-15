import { StateEffect, StateField, RangeSetBuilder, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { blockRanges, renderPreview } from './render';
import { previewOffset } from './preview';

class Formatted extends WidgetType {
  constructor(
    readonly text: string,
    readonly start: number,
  ) {
    super();
  }
  eq(other: Formatted) {
    return this.text === other.text && this.start === other.start;
  }
  toDOM(view: EditorView) {
    const host = document.createElement('div');
    host.className = 'safe-markdown live-block';
    host.innerHTML = renderPreview(this.text);
    host.onmousedown = (e) => {
      if (e.button !== 0 || !(e.target instanceof Element)) return;
      e.preventDefault();
      if (e.target.closest('button,a,input')) return;
      const offset = previewOffset(host, e.target, e.clientX, e.clientY) ?? 0;
      view.dispatch({
        selection: { anchor: this.start + Math.min(offset, this.text.length) },
        userEvent: 'select.pointer',
      });
      view.focus();
    };
    host.onclick = (e) => {
      // In a note task boxes are controls; in a model reply they stay read-only.
      if (!(e.target instanceof HTMLInputElement)) return;
      const index = Array.from(host.querySelectorAll('input')).indexOf(e.target);
      const match = Array.from(this.text.matchAll(/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\] /gm))[index];
      if (!match) return;
      const from = this.start + match.index! + match[0].lastIndexOf('[') + 1;
      view.dispatch({
        changes: { from, to: from + 1, insert: e.target.checked ? 'x' : ' ' },
        userEvent: 'input',
      });
    };
    for (const box of host.querySelectorAll('input')) box.disabled = false;
    return host;
  }
}

export const sourceMode = StateEffect.define<boolean>();
export const composition = StateEffect.define<boolean>();
type Ranges = ReturnType<typeof blockRanges>;
function blocks(state: EditorState, ranges: Ranges) {
  const result = new RangeSetBuilder<Decoration>();
  const { doc, selection } = state;
  for (const [first, end] of ranges) {
    const from = doc.line(first + 1).from,
      to = doc.line(Math.min(doc.lines, end)).to;
    if (to <= from || selection.ranges.some((r) => r.from <= to && r.to >= from)) continue;
    result.add(
      from,
      to,
      Decoration.replace({ block: true, widget: new Formatted(doc.sliceString(from, to), from) }),
    );
  }
  return result.finish();
}

type Preview = { source: boolean; composing: boolean; decorations: DecorationSet; ranges?: Ranges };
export const previewField = StateField.define<Preview>({
  create(state) {
    const ranges = blockRanges(state.doc.toString());
    return { source: false, composing: false, ranges, decorations: blocks(state, ranges) };
  },
  update(value, tr) {
    let { source, composing } = value;
    for (const effect of tr.effects) {
      if (effect.is(sourceMode)) source = effect.value;
      if (effect.is(composition)) composing = effect.value;
    }
    if (!tr.docChanged && !tr.selection && source === value.source && composing === value.composing)
      return value;
    // Moving the caret must not reparse the entire manuscript. During IME
    // composition only map positions, then parse the committed text once.
    let ranges = tr.docChanged ? undefined : value.ranges;
    if (source) return { source, composing, ranges, decorations: Decoration.none };
    if (composing) return { source, composing, ranges, decorations: value.decorations.map(tr.changes) };
    ranges ??= blockRanges(tr.state.doc.toString());
    return { source, composing, ranges, decorations: blocks(tr.state, ranges) };
  },
  provide: (field) => EditorView.decorations.from(field, (v) => v.decorations),
});
