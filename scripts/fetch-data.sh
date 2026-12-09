#!/usr/bin/env bash
# Download a released web-data bundle into apps/web/public/data.
#
# Usage:
#   scripts/fetch-data.sh v0.2.1
#   scripts/fetch-data.sh            # latest release
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAG="${1:-}"
OUT="$ROOT/apps/web/public/data"

mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [[ -n "$TAG" ]]; then
  gh release download "$TAG" \
    --repo HakkaCL/rime-hakka \
    --pattern 'rime-hakka-web-data*.zip' \
    --dir "$TMP"
else
  gh release download \
    --repo HakkaCL/rime-hakka \
    --pattern 'rime-hakka-web-data*.zip' \
    --dir "$TMP"
fi

unzip -o "$TMP"/*.zip -d "$OUT"
echo "web data written to $OUT"
