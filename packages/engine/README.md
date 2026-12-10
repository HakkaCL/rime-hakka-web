# @hakka/ime-engine

A small, dependency-free browser IME engine for the `HKD1` dictionary format
produced by [`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka).

- No WASM, no `librime`, no YAML parsing at runtime.
- Segments continuous spelling into a syllable lattice, then runs the
  Rime-compatible unigram Viterbi decoder.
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
});

const result = engine.candidates("ngai he hag ga ngin");
console.log(result.sentence.text);       // 𠊎係客家人
console.log(result.sentence.path);       // bucket/entry steps
console.log(engine.formatSentence(result.sentence.path)); // ngai2 he5 ...

engine.setIncludeCommon(false);          // native dictionary only
```

The binary format and the optional spelling sidecar are documented in
[`../../docs/data-format.md`](../../docs/data-format.md).  The `.gram` reader
implements librime-octagram's Darts double-array lookup and `Octagram::Query`
scoring; with grammar enabled the sentence decoder follows Rime's top-7
`Poet` beam search.

## API

- `parseDictionary(arrayBuffer | Uint8Array)` → parsed dictionary
- `createEngine({ data, spellings?, grammar?, grammarConfig?, includeCommon?, maxCandidates?, useGrammar? })`
  - `.decode(input, overrides?)` → `{ text, score, path } | null`
  - `.candidates(input, overrides?)` →
  `{ input, sentence, words, groups, segments, segment, preedit, reach,
  hasExactMatch }`
  - `sentence`: the best full-input decode, or `null` when the whole input
    cannot be resolved into dictionary words.
  - `words`: exact full-input word candidates.
  - `groups`: candidate groups keyed by the first spelling, in Rime's menu
    order (longest spelling first). Each group carries `spelling`, `end`,
    `remaining`, `reading`, and `candidates`. Exact full-input words come
    first in the host menu, then the groups; page through them with a page
    size of 5 to match Rime.
  - `segments`: the first group's homophones (convenience for hosts that do
    not page), each carrying `remaining`.
  - `segment`: `{ start, end, spelling, reading, remaining }` describing the
    current first segment, so a host can keep composing one syllable at a
    time. This works even when `sentence` is `null` (for example
    `ngaihezzz`), matching Rime's per-segment candidate behaviour.
  - `preedit`: the input formatted with syllable spaces, e.g. `ngai he hag ga
    ngin`, matching Rime's preedit spelling hints. Hosts can show the raw
    spelling with the first segment highlighted when a group candidate is
    selected.
  - `.setIncludeCommon(boolean)`
  - `.setUseGrammar(boolean)` — toggle the `.gram` beam search
  - `.setPrecedingText(string)` — optional context for the grammar model
  - `.formatReading(bucketId, entry)`
  - `.formatSentence(path)`
  - `.spellingsForText(text, { words? })` → `{ input, reading, words } |
    null`; reverse lookup for the active dialect. `words` is an optional
    preferred Han segmentation; compounds missing from the dialect fall back
    to their components.
- Low-level: `buildSyllableEdges`, `buildBucketTrie`, `analyze`, `formatReading`.

## Status

Milestone 0: unigram decoding. Grammar-aware `.gram`/octagram decoding is
planned as an optional layer; partial-input completion and abbreviations are
not implemented yet.
