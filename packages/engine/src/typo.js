/**
 * 1-edit QWERTY/omission/transposition typo index for strict Two-Bucket recovery.
 *
 * Precomputes 1-edit neighbors (single deletion, adjacent transposition,
 * QWERTY-adjacent substitution) for spellings of length >= 3, strictly skipping
 * keys already present in the exact `variants` map so canonical spellings are
 * never shadowed.
 */

import { normalizeInput } from "./segment.js";
import { spellingAbbrevCount } from "./spellings.js";

const QWERTY_ADJ = {
  q: "wa",
  w: "qeas",
  e: "wrds",
  r: "etdf",
  t: "ryfg",
  y: "tugh",
  u: "yihj",
  i: "uojk",
  o: "ipkl",
  p: "ol",
  a: "qwsz",
  s: "weadzx",
  d: "ersfxc",
  f: "rtdgcv",
  g: "tyfhvb",
  h: "yugjbn",
  j: "uihknm",
  k: "iojlm",
  l: "opk",
  z: "asx",
  x: "zsdc",
  c: "xdfv",
  v: "cfgb",
  b: "vghn",
  n: "bhjm",
  m: "njk",
};

const PHONO_INITIAL_PAIRS = [
  ["rh", "ng"],
  ["ng", "rh"],
  ["zh", "z"],
  ["z", "zh"],
  ["ch", "c"],
  ["c", "ch"],
  ["sh", "s"],
  ["s", "sh"],
  ["n", "l"],
  ["l", "n"],
  ["f", "v"],
  ["v", "f"],
];

const PHONO_RIME_CODA_PAIRS = [
  ["ed", "id"],
  ["id", "ed"],
  ["en", "in"],
  ["in", "en"],
  ["eu", "iu"],
  ["iu", "eu"],
  ["b", "p"],
  ["d", "t"],
  ["g", "k"],
];

export const TYPO_CREDIBILITY = -3.5;

/**
 * Build a Map<typoSpelling, number[]> mapping 1-edit and Hakka phonological
 * confusion typo keys to canonical syllable IDs.
 *
 * @param {Map<string, number[]>} variants
 * @returns {{ map: Map<string, number[]>, maxLength: number }}
 */
export function buildTypoIndex(variants) {
  const tmp = new Map();
  let maxLength = 0;

  const add = (key, syllableIds) => {
    if (!key || variants.has(key)) {
      return;
    }
    let set = tmp.get(key);
    if (!set) {
      set = new Set();
      tmp.set(key, set);
    }
    for (const id of syllableIds) {
      set.add(id);
    }
    if (key.length > maxLength) {
      maxLength = key.length;
    }
  };

  for (const [spelling, syllableIds] of variants.entries()) {
    const n = spelling.length;
    // Hakka phonological confusion pairs (fallback-only, never shadows exact variants)
    for (const [from, to] of PHONO_INITIAL_PAIRS) {
      if (
        spelling.startsWith(from) &&
        !(from === "n" && spelling.startsWith("ng"))
      ) {
        add(to + spelling.slice(from.length), syllableIds);
      }
    }
    for (const [from, to] of PHONO_RIME_CODA_PAIRS) {
      if (spelling.endsWith(from) && n > from.length) {
        add(spelling.slice(0, -from.length) + to, syllableIds);
      }
    }
    if (n < 3) {
      continue;
    }
    // Single-character deletion (e.g. `ngi` for `ngai`)
    for (let i = 0; i < n; i += 1) {
      add(spelling.slice(0, i) + spelling.slice(i + 1), syllableIds);
    }
    // Adjacent transposition (e.g. `gnai` for `ngai`, `shdi` for `shid`)
    for (let i = 0; i < n - 1; i += 1) {
      if (spelling[i] === spelling[i + 1]) {
        continue;
      }
      add(
        spelling.slice(0, i) +
          spelling[i + 1] +
          spelling[i] +
          spelling.slice(i + 2),
        syllableIds
      );
    }
    // QWERTY-adjacent substitution (e.g. `shuf` for `shid`)
    for (let i = 0; i < n; i += 1) {
      const ch = spelling[i];
      const neighbors = QWERTY_ADJ[ch];
      if (!neighbors) {
        continue;
      }
      for (const alt of neighbors) {
        add(spelling.slice(0, i) + alt + spelling.slice(i + 1), syllableIds);
      }
    }
  }

  const map = new Map();
  for (const [key, set] of tmp.entries()) {
    map.set(key, Array.from(set));
  }
  return { map, maxLength };
}

/**
 * Build syllable edges including 1-edit typo edges only on substrings that have
 * no exact variant match (exact spellings always take precedence).
 */
export function buildTypoSyllableEdges(
  input,
  variants,
  maxVariantLength,
  typoIndex,
  spellingMeta = null
) {
  const normalized = normalizeInput(input);
  const length = normalized.length;
  const maxSpan = Math.max(maxVariantLength || 0, typoIndex?.maxLength || 0);
  const edges = Array.from({ length: length + 1 }, () => []);
  if (length === 0 || maxSpan <= 0) {
    return { normalized, length, edges };
  }

  const typoMap = typoIndex?.map ?? null;
  for (let start = 0; start < length; start += 1) {
    const limit = Math.min(maxSpan, length - start);
    for (let span = 1; span <= limit; span += 1) {
      const spelling = normalized.slice(start, start + span);
      const exactIds = variants.get(spelling);
      if (exactIds) {
        for (const syllableId of exactIds) {
          const abbrevCount = spellingAbbrevCount(
            spellingMeta,
            spelling,
            syllableId
          );
          // Skip pure abbreviation edges inside typo fallback to avoid noisy matches
          if (abbrevCount > 0) {
            continue;
          }
          edges[start].push({
            end: start + span,
            syllableId,
            credibility: 0,
            isTypo: false,
          });
        }
        continue;
      }
      if (typoMap && span >= 2) {
        const typoIds = typoMap.get(spelling);
        if (typoIds) {
          for (const syllableId of typoIds) {
            edges[start].push({
              end: start + span,
              syllableId,
              credibility: TYPO_CREDIBILITY,
              isTypo: true,
            });
          }
        }
      }
    }
  }
  return { normalized, length, edges };
}
