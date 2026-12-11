#!/usr/bin/env bash
# Installs the latest Lares for Mac from GitHub Releases, from Terminal.
#   curl -fsSL https://raw.githubusercontent.com/lzugaz/Lares/main/scripts/install-mac.sh | bash
# The app is not notarized. A file fetched with curl carries no quarantine flag, so macOS does not
# show the "can't be opened" block that a browser download gets.
set -euo pipefail

REPO="lzugaz/Lares"
API="https://api.github.com/repos/$REPO/releases/latest"
MIN_MACOS=12

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

[ "$(uname -s)" = "Darwin" ] || fail "This installer is for macOS. Other systems: https://github.com/$REPO#readme"
[ "$(uname -m)" = "arm64" ] || fail "Lares for Mac needs an Apple silicon Mac (M1 or newer). This Mac is $(uname -m)."
macos="$(sw_vers -productVersion)"
[ "${macos%%.*}" -ge "$MIN_MACOS" ] || fail "Lares needs macOS $MIN_MACOS or newer. This Mac has macOS $macos."

tmp="$(mktemp -d)"
mount="$tmp/mount"
mounted=0
cleanup() {
  if [ "$mounted" = 1 ]; then hdiutil detach -quiet "$mount" >/dev/null 2>&1 || hdiutil detach -force -quiet "$mount" >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

say "Looking up the latest Lares release"
release="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$API")" || fail "Could not reach GitHub."
tag="$(printf '%s\n' "$release" | sed -nE 's/^ *"tag_name": *"([^"]+)".*/\1/p' | head -n 1)"
assets="$(printf '%s\n' "$release" | sed -nE 's/^ *"browser_download_url": *"([^"]+)".*/\1/p')"
dmg_url="$(printf '%s\n' "$assets" | grep -E '\.dmg$' | head -n 1 || true)"
feed_url="$(printf '%s\n' "$assets" | grep -E '/latest-mac\.yml$' | head -n 1 || true)"
[ -n "$tag" ] && [ -n "$dmg_url" ] || fail "The latest release has no disk image. See https://github.com/$REPO/releases/latest"
dmg="$tmp/${dmg_url##*/}"

say "Downloading Lares $tag"
curl -fSL --progress-bar -o "$dmg" "$dmg_url" || fail "The download failed."

# electron-builder lists each file in latest-mac.yml with its sha512 as base64.
expected=""
if [ -n "$feed_url" ]; then
  feed="$(curl -fsSL "$feed_url" || true)"
  expected="$(printf '%s\n' "$feed" | awk -v name="${dmg_url##*/}" '
    $0 ~ /^ *(- )?url: / { sub(/^ *(- )?url: */, ""); hit = ($0 == name); next }
    hit && $1 == "sha512:" { print $2; exit }
  ')"
fi
if [ -n "$expected" ]; then
  actual="$(openssl dgst -sha512 -binary "$dmg" | openssl base64 -A)"
  [ "$actual" = "$expected" ] || fail "The download does not match the published checksum. Nothing was installed."
  say "Checksum matches"
else
  say "No checksum is published for this release, so the download was not verified."
fi

say "Opening the disk image"
mkdir -p "$mount"
hdiutil attach -nobrowse -readonly -quiet -mountpoint "$mount" "$dmg" >/dev/null || fail "Could not open the disk image."
mounted=1
[ -d "$mount/Lares.app" ] || fail "Lares.app is not in the disk image."

# /Applications is writable by admin accounts. Others get the Applications folder in their home.
dest="/Applications"
if [ ! -w "$dest" ]; then
  dest="$HOME/Applications"
  mkdir -p "$dest"
fi

if pgrep -x Lares >/dev/null 2>&1; then
  say "Quitting the running Lares"
  osascript -e 'tell application "Lares" to quit' >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pgrep -x Lares >/dev/null 2>&1 || break
    sleep 1
  done
  pkill -x Lares >/dev/null 2>&1 || true
fi

say "Installing Lares in $dest"
rm -rf "$dest/.Lares.new"
ditto "$mount/Lares.app" "$dest/.Lares.new"
rm -rf "$dest/Lares.app"
mv "$dest/.Lares.new" "$dest/Lares.app"
xattr -dr com.apple.quarantine "$dest/Lares.app" 2>/dev/null || true

say "Opening Lares"
open "$dest/Lares.app"
say "Done."
