export type TextMatch = { start: number; end: number };

export function pageText(items: readonly ({ str: string; hasEOL?: boolean } | object)[]): string {
  return items
    .map((item) => ('str' in item ? `${item.str}${'hasEOL' in item && item.hasEOL ? '\n' : ''}` : ''))
    .join('');
}

function normalize(source: string) {
  let value = '';
  const starts: number[] = [],
    ends: number[] = [];
  let offset = 0;
  for (const character of source) {
    const end = offset + character.length;
    for (const normalized of character.normalize('NFKC').toLowerCase()) {
      const next = /\s/u.test(normalized) ? ' ' : normalized;
      if (next === ' ' && value.endsWith(' ')) {
        ends[ends.length - 1] = end;
        continue;
      }
      value += next;
      for (let index = 0; index < next.length; index++) {
        starts.push(offset);
        ends.push(end);
      }
    }
    offset = end;
  }
  return { value, starts, ends };
}

// Keep source offsets even when compatibility ligatures/case folding change length.
// The document search and the visible text layer use this same matching rule.
export function findTextMatches(source: string, query: string, limit = 300): TextMatch[] {
  const term = normalize(query).value.trim();
  if (!term) return [];
  const { value, starts, ends } = normalize(source);
  const found: TextMatch[] = [];
  for (
    let at = value.indexOf(term);
    at >= 0 && found.length < limit;
    at = value.indexOf(term, at + term.length)
  ) {
    found.push({ start: starts[at], end: ends[at + term.length - 1] });
  }
  return found;
}
