import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { LibraryMetadata } from './types';
export type Bibliography = { title: string; authors: string; year: string; doi: string; arxiv: string };
export type MetadataCandidate = Omit<Bibliography, 'arxiv'> & { source: string; url: string; exact: boolean };
export const METADATA_KEY = 'smartreader-next.metadata-lookup.v1';
export function networkMetadataEnabled(): boolean {
  try {
    return localStorage.getItem(METADATA_KEY) === 'allowed';
  } catch {
    return false;
  }
}
export function allowNetworkMetadata(allowed: boolean) {
  try {
    localStorage.setItem(METADATA_KEY, allowed ? 'allowed' : 'off');
  } catch {
    /* Never enables networking without a stored opt-in. */
  }
  window.dispatchEvent(new Event('metadata-preference'));
}
export function identifiers(text: string): { doi: string; arxiv: string } {
  return {
    doi: (text.match(/\b10\.\d{4,9}\/[^\s<>"\u0000-\u001f]+/i)?.[0] ?? '').replace(/[.,;:)}\]]+$/, ''),
    arxiv:
      text.match(
        /(?:arxiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)((?:\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?)/i,
      )?.[1] ?? '',
  };
}
function clean(v: unknown): string {
  return typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
}
export async function extractBibliography(pdf: PDFDocumentProxy, filename: string): Promise<Bibliography> {
  const { info } = await pdf.getMetadata();
  const metadata = info as Record<string, unknown>;
  const content = await (await pdf.getPage(1)).getTextContent();
  const runs = content.items.filter(
    (i): i is typeof i & { str: string; transform: number[]; height: number } => 'str' in i,
  );
  const text = runs
    .map((i) => i.str + ('hasEOL' in i && i.hasEOL ? '\n' : ' '))
    .join('')
    .slice(0, 40000);
  const id = identifiers(`${metadata.DOI ?? ''}\n${text}`);
  let title = clean(metadata.Title);
  if (
    !title ||
    /^(untitled|unknown|microsoft word|latex|document)/i.test(title) ||
    /\.(docx?|tex|pdf)$/i.test(title)
  ) {
    const max = Math.max(
      0,
      ...runs.filter((i) => i.str.trim().length > 2).map((i) => Math.hypot(i.transform[2], i.transform[3])),
    );
    const heading = runs
      .filter((i) => Math.hypot(i.transform[2], i.transform[3]) >= max * 0.85)
      .map((i) => i.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    title =
      heading.length >= 8 && heading.length <= 350 && /\s/.test(heading)
        ? heading
        : filename.replace(/\.pdf$/i, '');
  }
  // File creation date is not a publication year.
  const year = clean(metadata.PublicationDate).match(/(?:19|20)\d{2}/)?.[0] ?? '';
  return { title: title.slice(0, 2048), authors: clean(metadata.Author).slice(0, 8192), year, ...id };
}
export function titleSimilarity(a: string, b: string): number {
  const tokens = (s: string) =>
    new Set(
      s
        .toLocaleLowerCase()
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter(Boolean),
    );
  const x = tokens(a),
    y = tokens(b);
  if (!x.size || !y.size) return 0;
  return [...x].filter((t) => y.has(t)).length / new Set([...x, ...y]).size;
}
export function fillBibliography(
  original: LibraryMetadata,
  found: Pick<Bibliography, 'title' | 'authors' | 'year' | 'doi'>,
): LibraryMetadata {
  const value = { ...original };
  const filename =
    original.path
      .split('/')
      .at(-1)
      ?.replace(/\.pdf$/i, '') ?? '';
  if ((!value.title.trim() || value.title === filename) && found.title.trim())
    value.title = found.title.trim().slice(0, 2048);
  for (const field of ['authors', 'year', 'doi'] as const)
    if (!value[field].trim() && found[field]) value[field] = found[field];
  return value;
}
