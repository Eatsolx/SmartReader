import { describe, expect, it } from 'vitest';
import { findTextMatches, pageText } from '../../src/lib/pdf/text';

describe('shared search offsets', () => {
  it('does not invent spaces between text fragments, but preserves line breaks', () => {
    const text = pageText([
      { str: 'Search' },
      { str: 'able', hasEOL: true },
      { str: 'text' },
      { type: 'beginMarkedContent' },
    ]);
    expect(text).toBe('Searchable\ntext');
    expect(findTextMatches(text, 'searchable text')).toEqual([{ start: 0, end: 15 }]);
  });
  it('maps expanded ligatures, fullwidth letters and case changes back to source characters', () => {
    expect(findTextMatches('A ﬁne ＰＤＦ', 'fine pdf')).toEqual([{ start: 2, end: 9 }]);
    expect(findTextMatches('İstanbul', 'i')).toEqual([{ start: 0, end: 1 }]);
    expect(findTextMatches('😀 text', 'text')).toEqual([{ start: 3, end: 7 }]);
  });
  it('collapses repeated whitespace without moving highlight boundaries', () => {
    expect(findTextMatches('one \n  two one', 'ONE TWO')).toEqual([{ start: 0, end: 10 }]);
    expect(findTextMatches('a a a', 'a', 2)).toHaveLength(2);
    expect(findTextMatches('hello', ' ')).toEqual([]);
  });
});
