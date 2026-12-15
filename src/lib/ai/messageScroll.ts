import type { Conversation } from './types';

// A saved offset (including zero) means the reader paused following. Only
// scrolling back to the end should clear it, not an incoming token or a resize.
export class MessageScroll {
  private top = 0;

  constructor(
    private readonly list: HTMLElement,
    private readonly session: Conversation,
    private readonly save: () => void,
  ) {
    this.moveTo(session.scroll ?? list.scrollHeight);
  }

  private moveTo(offset: number) {
    this.list.scrollTop = offset;
    // Scroll events are asynchronous and can be coalesced. Record the actual
    // clamped position rather than ignoring the next (possibly user) event.
    this.top = this.list.scrollTop;
  }

  private remember(offset: number | undefined) {
    if (this.session.scroll === offset) return;
    this.session.scroll = offset;
    this.save();
  }

  wheel(event: WheelEvent) {
    if (event.ctrlKey || event.defaultPrevented) return;
    // A delta can arrive between the wheel gesture and its scroll event.
    if (event.deltaY < 0 && this.list.scrollTop > 0) this.remember(this.list.scrollTop);
    else if (event.deltaY > 0 && this.atEnd()) this.remember(undefined);
  }

  private atEnd() {
    // scrollHeight and clientHeight are integers; scrollTop can be fractional.
    return this.list.scrollHeight - this.list.clientHeight - this.list.scrollTop < 1;
  }

  scroll() {
    const top = Math.max(0, this.list.scrollTop);
    if (top === this.top) return;
    const down = top > this.top;
    this.top = top;
    const end = this.atEnd();
    if (down && end) this.remember(undefined);
    else if (!end || this.session.scroll !== undefined) this.remember(top);
  }

  resume() {
    this.remember(undefined);
    this.moveTo(this.list.scrollHeight);
  }

  follow() {
    // Also catch a keyboard/scrollbar move that hasn't dispatched scroll yet.
    this.scroll();
    if (this.session.scroll !== undefined) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && this.list.contains(selection.anchorNode)) return;
    this.moveTo(this.list.scrollHeight);
  }
}
