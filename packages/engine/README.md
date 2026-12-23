# @hakka/ime-engine

A small, dependency-free browser IME engine for the `HKD1` dictionary format
produced by [`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka).

- No WASM, no `librime`, no YAML parsing at runtime.
- Segments continuous spelling into a syllable lattice, then runs either
  Rime-compatible unigram Viterbi or `Rime::Grammar/1.0` top-7 `Poet` beam decoding.
- Fallback-only Two-Bucket Strict (`7+7`) typo recovery combining 1-edit
  deletion/transposition/QWERTY neighbors with Hakka phonological confusion pairs
  (`rh↔ng`, `zh/ch/sh↔z/c/s`, `n↔l`, `f↔v`, `ed↔id`, `en↔in`, `eu↔iu`, `-b/-d/-g↔-p/-t/-k`).
- Guarded inline English code-switching pass-through and optional trailing
  tone-digit (`1–8`) homophone filtering (strictly bypassed on clean lowercase Hakka).
- Opt-in Mozc-style decaying session cache (`DecayingUserCache`) using integer
  code-point keys and precomputed `log1p` bonuses.
- Exposes exact word candidates, toned readings, and a modern-word toggle.
- Runs in a page, a Web Worker, or Node (no DOM dependency).

## Usage

```js
import { createEngine } from "@hakka/ime-engine";

const data = await fetch("/data/hakka_huiyang.bin").then((response) =>
  response.arrayBuffer()
);

const engine = createEngine({
  data,
  spellings,                    // optional *.spellings.json sidecar
  grammar,                      // optional *.gram (Rime::Grammar/1.0)
  grammarConfig,                // schema grammar/* settings
  includeCommon: true,
  typoRecovery: true,
  codeSwitch: true,
  toneFilter: true,
  useUserCache: false,          // opt-in session adaptation
});

const result = engine.candidates("ngai he hag ga ngin");
console.log(result.sentence.text);       // 𠊎係客家人
console.log(result.sentence.path);       // bucket/entry steps
console.log(engine.formatSentence(result.sentence.path)); // ngai2 he5 ...

engine.setIncludeCommon(false);          // native dictionary only
engine.setUseUserCache(true);            // enable session cache
engine.observe("𠊎係客家人");
engine.resetUserCache();
```

The binary format and the optional spelling sidecar are documented in
[`../../docs/data-format.md`](../../docs/data-format.md).

## API

- `parseDictionary(arrayBuffer | Uint8Array)` → parsed dictionary
- `createEngine({ data, spellings?, grammar?, grammarConfig?, includeCommon?, maxCandidates?, useGrammar?, typoRecovery?, codeSwitch?, toneFilter?, useUserCache?, userCacheOptions? })`
  - `.decode(input, overrides?)` → `{ text, score, path, ... } | null`
  - `.candidates(input, overrides?)` → `{ input, sentence, words, groups, segments, segment, preedit, reach, hasExactMatch, typoRecovered, codeSwitched?, toneFiltered? }`
    - `sentence`: best full-input decode, or `null` when unresolved.
    - `words`: exact full-input word candidates.
    - `groups`: first-spelling candidate groups in Rime's longest-spelling-first order.
    - `segments` / `segment`: convenience access to the primary first-segment group.
    - `preedit`: syllable-spaced spelling hint string.
  - `.observe(text)` / `.resetUserCache()` — update or clear the session cache
  - `.setIncludeCommon(boolean)` / `.setUseGrammar(boolean)` / `.setPrecedingText(string)`
  - `.setTypoRecovery(boolean)` / `.setCodeSwitch(boolean)` / `.setToneFilter(boolean)` / `.setUseUserCache(boolean)`
  - `.getOptions()` — inspect active flags
  - `.formatReading(bucketId, entry)` / `.formatSentence(path)`
  - `.spellingsForText(text, { words? })` → `{ input, reading, words } | null`
- Low-level exports: `buildSyllableEdges`, `buildTypoIndex`, `buildBucketTrie`, `analyze`, `formatReading`, `formatSentence`, `normalizeInput`, `DecayingUserCache`, `hasCodeSwitchToken`, `hasToneDigitQuery`, `createGrammar`.
