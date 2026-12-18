# Contributing to Folio

Folio is a small local-first app. Keep changes focused and test what you touch.

## Setup

You need Node.js 18 or later. For the native app on macOS you also need the Tauri prerequisites: a stable Rust toolchain with Cargo, the Xcode command line tools, and Node/npm — see the official guide at https://v2.tauri.app/start/prerequisites/.

Run `npm test` from the repository root. It tests the local server and the comparison behind the change marks (`app/compare.js`). It needs Node.js 18 or later and doesn't need `npm ci` or Rust.

Run `npm ci` once before you build the editor or use `npm run app:dev` or `npm run app:build`.

## Commands

Run these from the repository root:

- `npm run build:editor` — rebuild `app/vendor/folio-editor.js` from `editor/entry.js`. Do this only to develop or update the editor. Keep the source and the bundle in sync; never hand-edit the bundle.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` — run the native (Rust) tests.
- `npm run app:dev` and `npm run app:build` — run or build the macOS app with Tauri. The build writes `src-tauri/target/release/bundle/macos/Folio.app`.
- `npm pack --dry-run` — inspect what the npm package would contain.
- `scripts/release-mac.sh` — build the signed, notarized Mac release and its Homebrew cask. See `RELEASING.md`.

## Reporting a problem or sending a patch

When you report a problem, include:

- Your OS and how you launched Folio: the local server or the Mac app.
- A minimal sample Markdown file that shows the problem. Do not include private or sensitive documents.
- What you expected and what happened.
- The relevant test or command output, if any.

For a pull request, add tests for the change and run the Rust suite only for native changes. For renderer changes, open the showcase in a browser and check a diagram, an equation, and a code block.
