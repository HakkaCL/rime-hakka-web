# Deploying the web demo

The app is a static Vite build. The generated data lives in
`apps/web/public/data` and is copied into `apps/web/dist/data` by
`npm run build`.

## Data source

The data repository produces `rime-hakka-web-data.zip` on every release.
Locally:

```bash
npm run data:build          # one dialect, from a sibling rime-hakka checkout
npm run data:build:all      # all dialects
```

In CI, check out `HakkaCL/rime-hakka` as a sibling directory and run the same
command. The `fetch-data.sh` helper downloads a released bundle with the
GitHub CLI:

```bash
scripts/fetch-data.sh v0.2.1
```

The zip is laid out at its root (`manifest.json`, `hakka_*.bin`,
`hakka_*.spellings.json`, optional `hakka_*.gram`), matching what the app
expects under `/data/`.

## GitHub Pages

1. Enable Pages with "GitHub Actions" as the source.
2. Use a workflow that checks out both repositories, runs
   `npm ci && npm run data:build && npm run build`, and uploads
   `apps/web/dist` with `actions/upload-pages-artifact`.
3. Set `base: "./"` (already configured) so project-site paths work.

## Cloudflare Pages

- Build command: `npm run data:build && npm run build`
- Output directory: `apps/web/dist`
- Root directory: the `rime-hakka-web` checkout
- Add `HakkaCL/rime-hakka` as a sibling checkout in the build step, or run
  `scripts/fetch-data.sh` before the build.

Cloudflare’s CDN serves brotli automatically; the Huiyang core pack is about
445 KB compressed.

## Caching

- HTML: short cache / revalidate.
- Hashed JS and CSS: immutable.
- `data/*.bin`, `data/*.spellings.json`, `data/*.gram`: long cache with a
  versioned filename. The manifest records the schema version and SHA-256;
  use it to invalidate when data changes.

## Version display

The footer reads `schemaVersion` from `manifest.json` and is intentionally
visible so a deployed demo can be matched to the Rime release it was built
from.
