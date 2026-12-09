/**
 * Spelling metadata exported beside HKD1 dictionaries.
 *
 * Rime's prism stores a spelling type and credibility for every
 * spelling/syllable pair.  Abbreviation rules add log(0.5) credibility per
 * application; normal spellings have credibility 0.  The sidecar lets the
 * browser engine favour full spellings and fall back to abbreviations only
 * when no normal path reaches the same position.
 */

export const ABBREVIATION_CREDIBILITY = -0.6931471805599453; // log(0.5)

function toText(data) {
  if (typeof data === "string") {
    return data;
  }
  if (data instanceof Uint8Array) {
    return new TextDecoder("utf-8").decode(data);
  }
  if (data instanceof ArrayBuffer) {
    return new TextDecoder("utf-8").decode(new Uint8Array(data));
  }
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder("utf-8").decode(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    );
  }
  return null;
}

/**
 * @param {object|string|ArrayBuffer|Uint8Array} input sidecar JSON
 * @returns {Map<string, number>} `spelling\u0000syllableId` -> abbrev count
 */
export function parseSpellingMeta(input) {
  let data = input;
  if (typeof data !== "object" || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    const text = toText(data);
    if (text === null) {
      return new Map();
    }
    data = JSON.parse(text);
  }
  const rows = Array.isArray(data) ? data : data?.rows;
  const result = new Map();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 3) {
        continue;
      }
      const [spelling, syllableId, count] = row;
      if (typeof spelling !== "string" || !Number.isFinite(syllableId)) {
        continue;
      }
      result.set(`${spelling}\u0000${syllableId}`, Number(count) || 0);
    }
  }
  return result;
}

export function spellingAbbrevCount(meta, spelling, syllableId) {
  if (!meta) {
    return 0;
  }
  return meta.get(`${spelling}\u0000${syllableId}`) ?? 0;
}
