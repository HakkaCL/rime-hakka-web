# rime-hakka-web

Browser IME engine and web demo for [`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka).

**Live demo:** https://hakkacl.github.io/rime-hakka-web/

The goal is a **small, dependency-free browser engine** that loads a compact binary dictionary instead of shipping librime/WASM or a large preloaded data pack. The engine is intentionally data-driven: the Rime dictionaries remain the source of truth, and a Python exporter compiles them into the `HKD1` format.

## Status

Milestone 1 (data exporter + grammar-aware engine + web demo) is working:

- `rime-hakka/scripts/export_web_data.py` emits `manifest.json`, per-dialect `.bin` files, `*.spellings.json` credibility sidecars, and optional `.gram` files.
- `packages/engine` parses `HKD1`, segments continuous input with Rime spelling credibility, runs unigram Viterbi or the `.gram` octagram beam search, and exposes Rime-ordered candidate groups with toned readings, first-segment homophones, and syllable-spaced preedit.
- `apps/web` is a responsive, light/dark static demo with a dialect selector, modern-word and smart-sentence toggles, examples, and a caret-following candidate popup with Rime-style 5-candidate paging, paged menu keys/buttons, syllable-spaced preedit, raw-Return commit, and segment backspace.
- Tests cover the Huiyang gold probes, compatible spellings, the common-word toggle, grammar sentence resolution, abbreviation credibility, candidate paging data, and checksum validation.

Partial-input completion, composition-cursor editing, user-dictionary learning, and mobile polish remain.

### Known limitations

- The candidate menu matches Rime for full-spelling input: 5 candidates per page, page keys/buttons, exact-word-then-first-spelling ordering, syllable-spaced preedit, raw Return, and segment backspace. Verified with a key-by-key librime API probe in the project’s Ubuntu CI environment, using the same `hakka_huiyang` schema.
- Grammar-aware decoding is implemented in JavaScript: `Rime::Grammar/1.0` Darts parsing, `Octagram::Query` scoring, and Rime’s top-7 `Poet` beam search. The `.gram` pack is loaded per dialect and can be toggled with 智慧整句.
- Abbreviations are enabled. `*.spellings.json` records Rime’s abbreviation credibility (`log(0.5)` per abbreviation); the engine prunes abbreviation paths when a normal spelling reaches the same position. This keeps full spellings preferred while `zzz` and mixed abbreviated input still work.
- Left/Right/Tab composition-cursor editing is not implemented yet; Rime moves the cursor through the preedit and updates the candidate range.
- The demo is stateless; Rime’s user dictionary and per-session learning are not reproduced.
- The grammar model matches the Rime probe on 14 of the 16 hand-verified gold clauses; two semantically ambiguous clauses (`藍天南面`, `豬書頭狗病`) still differ because the demo has no user dictionary/learning or exact desktop-model state.
- `max_homophones` / `max_homographs` truncation is not reproduced; abbreviation-heavy exact-word menus can therefore differ from Rime in page count or order (for example the full-word order for `zzz`).
- Desktop-first; mobile system IME composition events are not handled yet.
- The example chips are Huiyang-specific. `data:build:all` exports all ten dialects and the dropdown switches between them, but parity coverage and examples currently target Huiyang.
- Rare characters such as `𠊎` depend on the system CJK font; a subsetted webfont is a later polish item.

## Measured payload (Huiyang)

| Item | Size |
|---|---:|
| `hakka_huiyang.bin` | 973,242 bytes raw |
| same file, brotli | about 445 KB |
| `hakka_huiyang.spellings.json` | 20,476 bytes raw |
| built app JS + CSS | 37.8 KB + 18.0 KB raw; about 17 KB gzip total |
| `.gram` (smart mode) | 2,467,884 bytes raw |

For comparison, TypeDuck Web serves about **34.9 MB** of brotli-compressed `rime.data` plus a **2.3 MB** wasm binary (about 37.2 MB total). The default Huiyang core (with modern words and spelling metadata) is about **445 KB** brotli plus roughly **17 KB** of gzipped app code, or **about 80× smaller on the wire** (the optional grammar pack is a separate 2.4 MB download). Building the native-only pack crosses **100×**. The raw HKD1 payload is about **90× smaller** than TypeDuck's full data pack.

## Layout

```text
rime-hakka-web/
  packages/engine/       # pure ESM engine: parser, segmentation, Viterbi
  apps/web/              # public demo (Vite)
  docs/data-format.md    # HKD1 byte-level specification
  docs/architecture.md   # engine and data-flow notes
  scripts/               # local data helpers
```

The data exporter lives in the data repository:

```text
rime-hakka/
  scripts/export_web_data.py
```

## Quick start

Requires Node.js 20+ and Python 3.10+ with PyYAML. The two repositories are expected to be siblings:

```text
~/Projects/rime-hakka
~/Projects/rime-hakka-web
```

```bash
cd ~/Projects/rime-hakka-web
npm install
npm run data:build          # export Huiyang into apps/web/public/data
npm test                    # engine unit + parity tests
npm run dev                 # start the web demo
```

To export every dialect (core data plus grammar packs):

```bash
npm run data:build:all
```

To inspect a decode from the command line:

```bash
node packages/engine/bin/decode.mjs \
  --data apps/web/public/data/hakka_huiyang.bin \
  --input "ngai he hag ga ngin" \
  --input "sid fan"
```

## Deploy

See [`docs/deploy.md`](docs/deploy.md). Cloudflare Pages is recommended because
it serves brotli automatically; the core Huiyang pack is about 445 KB
compressed. GitHub Pages works too, with gzip.

## Data flow

```text
rime-hakka (source of truth)
  *.dict.yaml + *_common.dict.yaml + *.schema.yaml + *.gram
        │ scripts/export_web_data.py
        ▼
  manifest.json + hakka_*.bin + *.spellings.json (+ *.gram)
        │ static files
        ▼
rime-hakka-web/apps/web
        │
        ▼
packages/engine: parse → segment → Viterbi / candidates
```

The generated data is intentionally not committed; run `npm run data:build` locally and in CI.

## Licensing

- Engine and web app: MIT.
- Dictionary data: CC BY 4.0, via `rime-hakka` and its `NOTICE.md`.
- The optional `.gram` grammar model is compiled in the BSD-3-Clause `Rime::Grammar/1.0` format.
