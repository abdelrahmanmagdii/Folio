#!/usr/bin/env bash
# Build Folio for release on macOS: a signed and notarized Folio.app inside a stapled DMG, plus
# the Homebrew cask that installs it. See RELEASING.md.
#
# Run it in your own Terminal: signing needs your login keychain.
#
#   APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
#   NOTARY_PROFILE=folio-notary \
#   FOLIO_DOWNLOAD_URL="https://example.com/downloads/Folio_{version}_aarch64.dmg" \
#   FOLIO_HOMEPAGE="https://example.com/folio" \
#   scripts/release-mac.sh
#
# NOTARY_PROFILE is a notarytool keychain profile, made once with
#   xcrun notarytool store-credentials folio-notary --apple-id you@example.com --team-id TEAMID
# {version} in FOLIO_DOWNLOAD_URL is replaced with the app's version.
# SKIP_NOTARIZE=1 signs without notarizing (for a quick local check; Gatekeeper will warn).
set -euo pipefail

cd "$(dirname "$0")/.."
die() { echo "release-mac: $*" >&2; exit 1; }

[[ "$(uname)" == Darwin ]] || die "this builds the Mac app, so run it on a Mac."
[[ -n "${APPLE_SIGNING_IDENTITY:-}" ]] || die "set APPLE_SIGNING_IDENTITY to your Developer ID Application identity (see: security find-identity -v -p codesigning)."
security find-identity -v -p codesigning | grep -qF "$APPLE_SIGNING_IDENTITY" \
  || die "no signing identity \"$APPLE_SIGNING_IDENTITY\" in your keychain."
if [[ -z "${SKIP_NOTARIZE:-}" ]]; then
  [[ -n "${NOTARY_PROFILE:-}" ]] || die "set NOTARY_PROFILE to a notarytool keychain profile (or SKIP_NOTARIZE=1)."
  [[ -n "${FOLIO_DOWNLOAD_URL:-}" ]] || die "set FOLIO_DOWNLOAD_URL to where the DMG will be downloaded from."
fi

version=$(node -p "require('./src-tauri/tauri.conf.json').version")
arch=$(uname -m); [[ "$arch" == arm64 ]] && arch=aarch64
bundle=src-tauri/target/release/bundle
app="$bundle/macos/Folio.app"
dmg="$bundle/dmg/Folio_${version}_${arch}.dmg"
echo "Folio $version ($arch)"

echo "== Tests"
npm test
(cd src-tauri && cargo test --quiet)

echo "== Build and sign"
rm -rf "$bundle/macos" "$bundle/dmg"
# Tauri signs the app with the hardened runtime when APPLE_SIGNING_IDENTITY is set.
APPLE_SIGNING_IDENTITY="$APPLE_SIGNING_IDENTITY" npx tauri build --bundles app,dmg
[[ -d "$app" && -f "$dmg" ]] || die "the build didn't produce $app and $dmg."
codesign --verify --deep --strict --verbose=2 "$app"
codesign --sign "$APPLE_SIGNING_IDENTITY" --timestamp --force "$dmg"

if [[ -n "${SKIP_NOTARIZE:-}" ]]; then
  echo "== Not notarized (SKIP_NOTARIZE): $dmg"
  exit 0
fi

echo "== Notarize (this usually takes a few minutes)"
xcrun notarytool submit "$dmg" --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"

echo "== Homebrew cask"
sha=$(shasum -a 256 "$dmg" | cut -d' ' -f1)
url=${FOLIO_DOWNLOAD_URL//\{version\}/$version}
homepage=${FOLIO_HOMEPAGE:-$url}
mkdir -p dist
esc() { local s=${1//\\/\\\\}; s=${s//&/\\&}; printf '%s' "${s//|/\\|}"; } # for sed's replacement text
sed -e "s|{{VERSION}}|$version|" -e "s|{{SHA256}}|$sha|" -e "s|{{URL}}|$(esc "$url")|" -e "s|{{HOMEPAGE}}|$(esc "$homepage")|" \
  packaging/homebrew/folio.rb.in > dist/folio.rb
cp "$dmg" dist/

cat <<EOF

Done.
  DMG:  dist/$(basename "$dmg")   sha256 $sha
  Cask: dist/folio.rb
Upload the DMG to $url, then copy dist/folio.rb into your tap's Casks/ folder.
EOF
