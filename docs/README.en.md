# SmartReader

[简体中文](../README.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)

SmartReader is a local-first PDF reader and Markdown editor for macOS, Windows and Linux. The current interface is in Simplified Chinese. You can read, search and take notes offline without an account.

![A sample document and a simulated conversation with page citations](reading.png)

- Read multiple documents, search across pages, restore your position and switch to dark paper without inverting figures.
- Organize an existing folder with tags and collections. The library stores metadata in `.smartreader/` next to your PDFs.
- Write Markdown notes with math, tables and links back to the source page.
- Ask about selected text, a figure or the current document. Follow page references back to the original. Use a local model, a compatible API or a local OpenCode service.

## Run from source

Install Node.js 22.13+ (24 recommended), stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. From the repository root:

```sh
npm ci
npm run desktop
```

The desktop app is named **SmartReader Next**. It targets macOS 15+, Windows 10/11 with WebView2 and Linux with WebKitGTK 4.1. Run `npm run package` to build local bundles under `src-tauri/target/release/bundle/`.

## Data and services

Opening a document does not send it to a model. When you send a message, the selected service receives the prompt, enabled context and attachments. You can turn off document context. Optional metadata lookup sends titles or identifiers to Crossref or arXiv. Desktop API keys use the system credential store. Local chat history and attachments are stored in an unencrypted SQLite database.

[MIT license](../LICENSE) · [Third-party notices](../THIRD_PARTY.md)
