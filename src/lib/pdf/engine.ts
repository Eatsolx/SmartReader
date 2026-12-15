import { getDocument, GlobalWorkerOptions, PDFDataRangeTransport } from 'pdfjs-dist/legacy/build/pdf.mjs';
export { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import type { DocumentSource } from '../platform/files';
import { readSourceRange } from './ranges';
import { ReaderCanvasFactory } from './nightColors';

GlobalWorkerOptions.workerSrc = workerUrl;
const CHUNK = 256 * 1024;

class LocalRangeTransport extends PDFDataRangeTransport {
  private stopped = false;
  constructor(
    private source: DocumentSource,
    private fail: (error: unknown) => void,
  ) {
    super(source.size, new Uint8Array(), true);
  }
  requestDataRange(begin: number, end: number): void {
    void this.read(begin, end).catch((error) => {
      if (!this.stopped) this.fail(error);
    });
  }
  private async read(begin: number, end: number) {
    const bytes = await readSourceRange(this.source, begin, end, () => this.stopped);
    if (bytes && !this.stopped) this.onDataRange(begin, bytes);
  }
  abort(): void {
    this.stopped = true;
  }
}

export function loadPdf(
  source: DocumentSource,
  password: (submit: (value: string) => void, reason: number) => void,
  fail: (error: unknown) => void,
): PDFDocumentLoadingTask {
  const range = new LocalRangeTransport(source, fail);
  const task = getDocument({
    range,
    rangeChunkSize: CHUNK,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: new URL('/pdf/cmaps/', window.location.href).href,
    cMapPacked: true,
    iccUrl: new URL('/pdf/iccs/', window.location.href).href,
    standardFontDataUrl: new URL('/pdf/standard_fonts/', window.location.href).href,
    wasmUrl: new URL('/pdf/wasm/', window.location.href).href,
    enableXfa: false,
    CanvasFactory: ReaderCanvasFactory,
  });
  task.onPassword = password;
  return task;
}
