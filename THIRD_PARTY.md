# Third-party software

This implementation uses the following upstream projects. Their licenses remain
in force; this inventory does not replace the license texts shipped with them.

| Component | Upstream | License |
| --- | --- | --- |
| PDF.js / pdfjs-dist | https://github.com/mozilla/pdf.js | Apache-2.0 |
| Tauri / JavaScript API / CLI | https://github.com/tauri-apps/tauri | MIT OR Apache-2.0 |
| Tauri opener plugin | https://github.com/tauri-apps/plugins-workspace | MIT OR Apache-2.0 |
| Svelte | https://github.com/sveltejs/svelte | MIT |
| CodeMirror 6 | https://codemirror.net/ | MIT |
| markdown-it | https://github.com/markdown-it/markdown-it | MIT |
| KaTeX | https://github.com/KaTeX/KaTeX | MIT |
| Vite and Svelte Vite plugin | https://github.com/vitejs/vite / https://github.com/sveltejs/vite-plugin-svelte | MIT |
| rfd | https://github.com/PolyMeilex/rfd | MIT |
| Serde | https://github.com/serde-rs/serde | MIT OR Apache-2.0 |
| reqwest | https://github.com/seanmonstar/reqwest | MIT OR Apache-2.0 |
| keyring | https://github.com/hwchen/keyring-rs | MIT OR Apache-2.0 |
| rusqlite | https://github.com/rusqlite/rusqlite | MIT |
| SQLite | https://sqlite.org | Public domain |
| sha2 | https://github.com/RustCrypto/hashes | MIT OR Apache-2.0 |
| quick-xml | https://github.com/tafia/quick-xml | MIT |
| winapi-util | https://github.com/BurntSushi/winapi-util | Unlicense OR MIT |
| cc | https://github.com/rust-lang/cc-rs | MIT OR Apache-2.0 |
| Tokio / futures-util | https://github.com/tokio-rs/tokio / https://github.com/rust-lang/futures-rs | MIT / MIT OR Apache-2.0 |

Build and test tools include TypeScript (Apache-2.0), Vitest (MIT) and Playwright
(Apache-2.0). The npm and Cargo lockfiles identify exact transitive dependencies.

`scripts/pdf-assets.mjs` copies PDF.js assets **including their accompanying
license files** into `public/pdf/`, which Vite includes in the application.
Fonts and image decoders have their own notices, including Foxit/Liberation,
OpenJPEG, JBIG2, QCMS and QuickJS notices. Preserve these files when distributing
or changing the asset-copy process. No PDFium or MuPDF binaries are included.

`src/text-layer.css` and the empty selection-tail handling in
`src/lib/pdf/textGeometry.ts` adapt PDF.js TextLayer/TextLayerBuilder techniques
(Mozilla Foundation, Apache-2.0). Attribution is retained in those source files;
the bundled `pdf/LICENSE` contains the license text.

The AppKit adapter is a new implementation using public Apple APIs. PageFlow's
Apache-2.0 window-controller design was a research reference:
https://github.com/pinchen147/PageFlow . No PageFlow branding or assets are used.

AI provider configuration is an independent implementation informed by CC Switch's
separation of presets, API roots, wire protocols and editable models:
https://github.com/farion1231/cc-switch (MIT, Copyright (c) 2025 Jason Young).
No CC Switch source, branding, sponsored relay links or external CLI configuration
management is bundled. Provider names identify compatible third-party APIs; their
service terms, model availability and API charges remain separate.

The workspace independently references Zotero's collection/tag/trash concepts
(https://www.zotero.org/support/collections_and_tags), assistant-ui's
Thread/Message/Composer organization (https://github.com/assistant-ui/assistant-ui,
MIT) and LibreChat's searchable/pinned/archived conversation and branch workflows
(https://github.com/danny-avila/LibreChat, MIT). No source, assets, React/server
runtime or branding from these applications is bundled. Obsidian-style ordinary
folder ownership is a product model, not an imported Obsidian implementation.

The PDF night-color renderer (`src/lib/pdf/nightColors.ts`) independently
implements drawing-time recoloring inspired by doq's reader mode:
https://github.com/shivaprsd/doq (MIT, Copyright (c) 2020–2026 Shiva Prasad).
No doq dependency, global prototype patch, image filter or branding is included.
The reference's MIT notice is retained below:

> Copyright (c) 2020-2026 Shiva Prasad
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

For binary releases, generate a transitive dependency inventory for each target
from `package-lock.json` and `src-tauri/Cargo.lock`. Include the applicable
license texts and notices with the binaries. See [the release guide](docs/RELEASING.md).
