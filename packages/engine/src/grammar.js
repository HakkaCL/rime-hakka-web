/**
 * Rime::Grammar/1.0 (librime-octagram) reader and scorer.
 *
 * The file is a mapped-file image:
 *   char     format[32];
 *   uint32_t db_checksum;
 *   uint32_t double_array_size;
 *   OffsetPtr<char> double_array;  // offset relative to this field
 *
 * The payload is a Darts-clone double-array trie whose keys are the compact
 * grammar encoding of `context + word` (with `$` for sentence-final scores).
 * Values are log probabilities scaled by 10000.
 *
 * This mirrors lotem/librime-octagram's gram_db / gram_encoding / octagram
 * sources.  No wasm, no native code.
 */

const FORMAT_PREFIX = "Rime::Grammar/";
const FORMAT = "Rime::Grammar/1.0";
const K_MAX_RESULTS = 8;
const K_VALUE_SCALE = 10000;

// Defaults from librime-octagram's GrammarConfig.  The schema overrides them.
const DEFAULT_CONFIG = {
  collocation_max_length: 4,
  collocation_min_length: 3,
  collocation_penalty: -12,
  non_collocation_penalty: -12,
  weak_collocation_penalty: -24,
  rear_penalty: -18,
};

function toBytes(data) {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new TypeError("grammar expects an ArrayBuffer or Uint8Array");
}

/**
 * Parse the Rime::Grammar/1.0 image and return the double-array units.
 */
export function parseGrammar(data) {
  const bytes = toBytes(data);
  if (bytes.byteLength < 44) {
    throw new Error("Grammar data is too short");
  }
  const header = new TextDecoder("utf-8").decode(bytes.subarray(0, 32));
  if (!header.startsWith(FORMAT_PREFIX)) {
    throw new Error(`Bad grammar format: ${JSON.stringify(header.replace(/\0.*$/, ""))}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const doubleArraySize = view.getUint32(36, true);
  const offsetField = 40;
  const arrayOffset = offsetField + view.getUint32(offsetField, true);
  const byteLength = doubleArraySize * 4;
  if (arrayOffset + byteLength > bytes.byteLength) {
    throw new Error("Grammar double-array image is truncated");
  }

  const absolute = bytes.byteOffset + arrayOffset;
  let units;
  if (absolute % 4 === 0) {
    units = new Uint32Array(bytes.buffer, absolute, doubleArraySize);
  } else {
    const copy = bytes.slice(arrayOffset, arrayOffset + byteLength);
    units = new Uint32Array(copy.buffer, copy.byteOffset, doubleArraySize);
  }
  return { format: FORMAT, units, size: doubleArraySize };
}

/* ── Darts-clone double-array primitives ─────────────────────────────── */

function hasLeaf(unit) {
  return ((unit >>> 8) & 1) === 1;
}

function unitLabel(unit) {
  return ((unit & 0x80000000) | (unit & 0xff)) >>> 0;
}

function unitOffset(unit) {
  return ((unit >>> 10) << ((unit & 0x200) >>> 6)) >>> 0;
}

function unitValue(unit) {
  return unit & 0x7fffffff;
}

/** Follow a complete key and return the node position, or null. */
function traverse(units, key) {
  let nodePos = 0;
  let unit = units[0];
  for (let index = 0; index < key.length; index += 1) {
    nodePos = (nodePos ^ unitOffset(unit) ^ key[index]) >>> 0;
    unit = units[nodePos];
    if (unitLabel(unit) !== key[index]) {
      return null;
    }
  }
  return nodePos;
}

/** commonPrefixSearch() from Darts-clone, capped at 8 results. */
function commonPrefixSearch(units, key, nodePos) {
  const results = [];
  let id = nodePos;
  let unit = units[id];
  id = (id ^ unitOffset(unit)) >>> 0;
  for (let index = 0; index < key.length; index += 1) {
    id = (id ^ key[index]) >>> 0;
    unit = units[id];
    if (unitLabel(unit) !== key[index]) {
      break;
    }
    id = (id ^ unitOffset(unit)) >>> 0;
    if (hasLeaf(unit) && results.length < K_MAX_RESULTS) {
      results.push({
        value: unitValue(units[id]),
        length: index + 1,
      });
    }
  }
  return results;
}

/* ── Grammar encoding ────────────────────────────────────────────────── */

/**
 * Rime's compact UTF-8-to-byte encoding (gram_encoding.cc).  The output is a
 * Uint8Array of bytes, not a NUL-terminated C string.
 */
export function encodeGrammarText(text) {
  const out = [];
  for (const char of String(text)) {
    const u = char.codePointAt(0);
    if (u < 0x80) {
      out.push(u === 0 ? 0xe0 : u);
    } else if (u >= 0x4000 && u < 0xa000) {
      if ((u & 0xff) === 0) {
        out.push(0xe1, ((u >> 8) + 0x40) & 0xff);
      } else {
        out.push(((u >> 8) + 0x40) & 0xff, u & 0xff);
      }
    } else {
      let bits = 32;
      let value = u >>> 0;
      while (bits > 0 && (value & 0xfe000000) === 0) {
        bits -= 7;
        value = (value << 7) >>> 0;
      }
      let count = Math.floor((bits + 6) / 7);
      out.push((0xe0 | count) & 0xff);
      while (count > 0) {
        count -= 1;
        out.push((((value >>> 25) & 0x7f) | 0x80) & 0xff);
        value = (value << 7) >>> 0;
      }
    }
  }
  return Uint8Array.from(out);
}

function advanceEncoded(bytes, position) {
  const byte = bytes[position];
  if ((byte & 0x80) === 0) {
    return position + 1;
  }
  if ((byte & 0xf0) === 0xe0) {
    return position + (byte & 0x0f) + 1;
  }
  return position + 2;
}

function encodedLength(bytes, length = bytes.length) {
  let count = 0;
  let position = 0;
  while (position < length) {
    position = advanceEncoded(bytes, position);
    count += 1;
  }
  return count;
}

function lastNUnicode(text, max) {
  return Array.from(String(text)).slice(-max).join("");
}

function firstNUnicode(text, max) {
  return Array.from(String(text)).slice(0, max).join("");
}

function scaleValue(value) {
  return value >= 0 ? value / K_VALUE_SCALE : -1;
}

/* ── Octagram::Query ─────────────────────────────────────────────────── */

function query(grammar, context, word, isRear) {
  const config = grammar.config;
  if (!grammar.units || !context) {
    return config.non_collocation_penalty;
  }

  const n = Math.min(8, config.collocation_max_length - 1);
  const contextText = lastNUnicode(context, n);
  const wordText = firstNUnicode(word, n);
  const contextQuery = encodeGrammarText(contextText);
  const wordQuery = encodeGrammarText(wordText);
  const contextQueryLength = encodedLength(contextQuery);
  const wordQueryLength = encodedLength(wordQuery);
  const wordLength = Array.from(String(word)).length;

  let result = config.non_collocation_penalty;
  let contextPtr = 0;
  for (let contextLen = contextQueryLength; contextLen > 0; contextLen -= 1) {
    const node = traverse(grammar.units, contextQuery.subarray(contextPtr));
    if (node !== null) {
      const matches = commonPrefixSearch(grammar.units, wordQuery, node);
      for (const match of matches) {
        const matchLen = encodedLength(wordQuery, match.length);
        const collocationLen = contextLen + matchLen;
        const wholeQuery =
          contextPtr === 0 && match.length === wordQuery.length;
        const candidate =
          scaleValue(match.value) +
          (collocationLen >= config.collocation_min_length || wholeQuery
            ? config.collocation_penalty
            : config.weak_collocation_penalty);
        if (candidate > result) {
          result = candidate;
        }
      }
    }
    if (contextPtr >= contextQuery.length) {
      break;
    }
    contextPtr = advanceEncoded(contextQuery, contextPtr);
  }

  if (isRear && wordQueryLength === wordLength) {
    const node = traverse(grammar.units, wordQuery);
    if (node !== null) {
      const matches = commonPrefixSearch(
        grammar.units,
        encodeGrammarText("$"),
        node
      );
      if (matches.length) {
        const candidate =
          scaleValue(matches[0].value) + config.rear_penalty;
        if (candidate > result) {
          result = candidate;
        }
      }
    }
  }

  return result;
}

/**
 * Build a grammar scorer from a Rime::Grammar/1.0 image.
 */
export function createGrammar(data, config = {}) {
  const parsed = parseGrammar(data);
  const merged = { ...DEFAULT_CONFIG };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (config[key] !== undefined && config[key] !== null) {
      merged[key] = Number(config[key]);
    }
  }
  return {
    ...parsed,
    config: merged,
    query(context, word, isRear = false) {
      return query(this, context, word, isRear);
    },
  };
}
