# Releasing Folio

Folio ships two ways: the `folio` command on npm (the local server, which needs Node 18 or later) and the Mac app as a DMG that Homebrew can install. Nothing here runs automatically. You run each step yourself, because they need your npm login, your Apple Developer ID and a place to host the DMG.

## Before the first release

- **Pick a name on npm.** `folio-reader` is taken by another project, a similar Markdown reader, and so is `folio`. Change `name` in `package.json` to a free name (for example `folio-md`, or a scope you own such as `@you/folio`). Check a name with `npm view <name>`: a 404 means it's free. The command stays `folio` whatever the package is called.
- **Line up the version numbers.** `package.json` and `src-tauri/tauri.conf.json` each have one. They can differ, but a release is easier to talk about when they match.
- **Mac signing.** You need a *Developer ID Application* certificate in your login keychain (`security find-identity -v -p codesigning` lists it). Store your notarization credentials once:

  ```bash
  xcrun notarytool store-credentials folio-notary --apple-id you@example.com --team-id TEAMID
  ```

- **Homebrew tap.** Make a public repository named `homebrew-tap` with a `Casks/` folder. People then install with `brew install <you>/tap/folio`.

## npm

```bash
npm test
npm pack --dry-run   # check what ships: bin/, app/, README, LICENSE, CONTRIBUTING
npm publish          # runs the tests first (prepublishOnly)
```

After that, `npx <name> --browser notes.md` works without installing anything.

## Mac app

Run this in your own Terminal:

```bash
APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
NOTARY_PROFILE=folio-notary \
FOLIO_DOWNLOAD_URL="https://example.com/downloads/Folio_{version}_aarch64.dmg" \
FOLIO_HOMEPAGE="https://example.com/folio" \
scripts/release-mac.sh
```

The script runs the tests, builds and signs `Folio.app` with the hardened runtime, signs the DMG, has Apple notarize it and staples the ticket. It then writes `dist/Folio_<version>_aarch64.dmg` and `dist/folio.rb`. Upload the DMG to the address you gave, and copy `folio.rb` to `Casks/` in your tap.

The build is for Apple silicon only, and the cask says so. An Intel or universal build needs the `x86_64-apple-darwin` Rust target and `npx tauri build --target universal-apple-darwin`.

`SKIP_NOTARIZE=1 scripts/release-mac.sh` signs without notarizing, to check signing quickly. macOS will still warn when someone else opens that build.
