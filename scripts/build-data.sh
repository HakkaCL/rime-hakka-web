#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIALECT="${1:-huiyang}"
shift || true

python3 "$ROOT/../rime-hakka/scripts/export_web_data.py" \
  --dialect "$DIALECT" \
  --out "$ROOT/apps/web/public/data" \
  --fixtures \
  "$@"
