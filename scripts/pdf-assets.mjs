import { cp, mkdir, copyFile } from 'node:fs/promises';

// Copy the fonts, character maps and decoders from the SAME installed version
// as the worker. All runtime resources remain local, including in release builds.
const source = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const destination = new URL('../public/pdf/', import.meta.url);
await mkdir(destination, { recursive: true });
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(new URL(folder, source), new URL(folder, destination), { recursive: true });
}
await copyFile(new URL('LICENSE', source), new URL('LICENSE', destination));
