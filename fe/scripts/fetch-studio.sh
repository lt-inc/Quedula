#!/bin/sh
# Downloads the browser builds of the two open-source editors that the Studio tab embeds
# (clean-room Rust projects, MIT OR Apache-2.0) into public/studio-apps/. The binaries are not
# committed: versions and checksums are pinned here, and the Docker build runs this script.
#
#   sh scripts/fetch-studio.sh        (also: npm run fetch:studio)
set -eu

FILMCRAFT_VERSION=0.20.1
FILMCRAFT_SHA256=1cf3072e3f3b6535fcd024d6f6ab2a16cf7776345d868037dc630de0ad0dbbb8
EFFECTCRAFT_VERSION=0.24.1
EFFECTCRAFT_SHA256=8adc985f345d73207abc69a27938905aba1729b63c6c9b332d0244a7567424f1

cd "$(dirname "$0")/.."
OUT=public/studio-apps
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

fetch() { # name repo tag version sha256
  name=$1; repo=$2; tag=$3; version=$4; sha=$5
  if [ -f "$OUT/$name/.version" ] && [ "$(cat "$OUT/$name/.version")" = "$version" ]; then
    echo "$name $version already present"
    return
  fi
  zip="$name-web-$version.zip"
  echo "downloading $zip"
  curl -fsSL -o "$TMP/$zip" "https://github.com/$repo/releases/download/$tag/$zip"
  echo "$sha  $TMP/$zip" | sha256sum -c - >/dev/null || { echo "checksum mismatch for $zip" >&2; exit 1; }
  rm -rf "$OUT/$name"
  mkdir -p "$OUT/$name"
  unzip -q "$TMP/$zip" -d "$TMP/$name"
  mv "$TMP/$name/$name-web-$version"/* "$OUT/$name/"
  echo "$version" > "$OUT/$name/.version"
}

fetch filmcraft storytold/filmcraft "v$FILMCRAFT_VERSION" "$FILMCRAFT_VERSION" "$FILMCRAFT_SHA256"
fetch effectcraft storytold/effectcraft "v$EFFECTCRAFT_VERSION" "$EFFECTCRAFT_VERSION" "$EFFECTCRAFT_SHA256"
