#!/bin/sh
# Unpacks the browser builds of the two editors that the Studio tab embeds into public/studio-apps/.
# They are LT-Inc builds of FilmCraft and EffectCraft (private copies lt-inc/filmcraft and
# lt-inc/effectcraft: LT-Inc logo, working H.264 export in the browser). The release zips are kept in
# studio-assets/ with their checksums (SHA256SUMS), so the Docker build needs no network and no token.
#
#   sh scripts/unpack-studio.sh        (also: npm run studio:unpack)
#
# To update an editor: build its web zip in the private repo (packaging/web/package.sh), copy it to
# studio-assets/<name>-web-<version>-ltN.zip and run `shasum -a 256 *.zip > SHA256SUMS` there.
set -eu

cd "$(dirname "$0")/.."
SRC=studio-assets
OUT=public/studio-apps
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

found=0
for zip in "$SRC"/*.zip; do
  [ -e "$zip" ] || break
  found=1
  file=$(basename "$zip")
  name=${file%%-web-*}
  expected=$(grep "  $file\$" "$SRC/SHA256SUMS" | cut -d' ' -f1 || true)
  [ -n "$expected" ] || { echo "$file is missing from $SRC/SHA256SUMS" >&2; exit 1; }
  [ "$expected" = "$(sha256 "$zip")" ] || { echo "checksum mismatch for $file" >&2; exit 1; }
  if [ -f "$OUT/$name/.zip" ] && [ "$(cat "$OUT/$name/.zip")" = "$file" ]; then
    echo "$name: $file already unpacked"
    continue
  fi
  echo "unpacking $file"
  rm -rf "$OUT/$name"
  mkdir -p "$OUT/$name" "$TMP/$name"
  unzip -q "$zip" -d "$TMP/$name"
  # the zip holds one top-level folder, <name>-web-<version>/
  top=$(ls "$TMP/$name")
  cp -R "$TMP/$name/$top/." "$OUT/$name/"
  echo "$file" > "$OUT/$name/.zip"
done
[ "$found" = 1 ] || { echo "no zips in $SRC" >&2; exit 1; }
