/**
 * Reverse lookup: Han text -> Hakka spelling.
 *
 * The IME itself decodes spellings into Han text.  The demo also needs the
 * opposite direction for its example chips: given a Han phrase, show the
 * spelling that belongs to the currently selected dialect.  The dictionary
 * already contains every word's syllable ids and tone pattern, so this is a
 * small dynamic-programming segmentation over the dictionary's text table.
 */

import { formatReading } from "./viterbi.js";

const MAX_WORD_LENGTH = 8;

/**
 * Build a text -> best-entry index.  When a text has several readings, keep
 * the highest-weight entry; examples are short phrases and do not need every
 * heteronym.
 *
 * @param {object} dictionary parsed HKD1 dictionary
 * @returns {Map<string, {bucketId: number, entry: object}>}
 */
export function buildTextIndex(dictionary) {
  const index = new Map();
  for (let bucketId = 0; bucketId < dictionary.buckets.length; bucketId += 1) {
    const bucket = dictionary.buckets[bucketId];
    for (const entry of bucket.entries) {
      const text = dictionary.texts[entry.textId];
      const current = index.get(text);
      if (!current || entry.weight > current.entry.weight) {
        index.set(text, { bucketId, entry });
      }
    }
  }
  return index;
}

function entrySpelling(dictionary, hit) {
  const bucket = dictionary.buckets[hit.bucketId];
  return {
    text: dictionary.texts[hit.entry.textId],
    syllables: Array.from(
      bucket.syllableIds,
      (syllableId) => dictionary.syllables[syllableId]
    ),
    reading: formatReading(dictionary, bucket, hit.entry),
    weight: hit.entry.weight,
    isCommon: hit.entry.isCommon,
  };
}

function splitWord(dictionary, index, text) {
  const characters = Array.from(text);
  const length = characters.length;
  const best = new Array(length + 1).fill(null);
  best[length] = { segments: 0, score: 0, words: [] };

  for (let start = length - 1; start >= 0; start -= 1) {
    for (
      let span = 1;
      span <= Math.min(MAX_WORD_LENGTH, length - start);
      span += 1
    ) {
      const word = characters.slice(start, start + span).join("");
      const hit = index.get(word);
      if (!hit) {
        continue;
      }
      const rest = best[start + span];
      if (!rest) {
        continue;
      }
      // Prefer the fewest dictionary words (i.e. the longest compounds),
      // then the highest-weight reading.
      const segments = rest.segments + 1;
      const score = rest.score + Math.log(Math.max(1, hit.entry.weight));
      if (
        !best[start] ||
        segments < best[start].segments ||
        (segments === best[start].segments && score > best[start].score)
      ) {
        best[start] = {
          segments,
          score,
          words: [entrySpelling(dictionary, hit), ...rest.words],
        };
      }
    }
  }

  return best[0]?.words ?? null;
}

function resolveWord(dictionary, index, text) {
  const hit = index.get(text);
  if (hit) {
    return [entrySpelling(dictionary, hit)];
  }
  return splitWord(dictionary, index, text);
}

/**
 * Return the spelling for a Han phrase in the dictionary's dialect.
 *
 * `options.words` lets the caller provide a preferred word segmentation
 * (e.g. `["𠊎", "係", "客家人"]`); each word is looked up exactly first and
 * split only when the dialect lacks that compound.  Without it, the whole
 * phrase is segmented automatically.
 *
 * @param {object} dictionary parsed HKD1 dictionary
 * @param {Map<string, object>} index result of buildTextIndex()
 * @param {string} text Han text
 * @param {{words?: string[]}} [options]
 * @returns {{input: string, reading: string, words: object[]}|null}
 */
export function spellingsForText(dictionary, index, text, options = {}) {
  const source = String(text ?? "");
  if (!source) {
    return null;
  }

  let words;
  if (Array.isArray(options.words) && options.words.length > 0) {
    words = [];
    for (const word of options.words) {
      const resolved = resolveWord(dictionary, index, String(word));
      if (!resolved) {
        return null;
      }
      words.push(...resolved);
    }
  } else {
    words = splitWord(dictionary, index, source);
  }

  if (!words || words.length === 0) {
    return null;
  }

  return {
    input: words.flatMap((word) => word.syllables).join(" "),
    reading: words
      .map((word) => word.reading)
      .filter(Boolean)
      .join(" "),
    words,
  };
}
