/**
 * HKD1 binary dictionary parser.
 *
 * The format is intentionally tiny: no WASM, no YAML, no native dependencies.
 * See docs/data-format.md for the byte-level layout.
 */

const MAGIC = "HKD1";
const FORMAT_VERSION = 1;
const HEADER_SIZE = 28;

export const FLAG_TONES = 1 << 0;
export const FLAG_TEXT_ID_32 = 1 << 1;
export const FLAG_COMMON = 1 << 2;
export const FLAG_ABBREV = 1 << 3;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let value = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    value = CRC_TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = 0;
  }

  u8() {
    if (this.offset + 1 > this.bytes.byteLength) {
      throw new Error("Unexpected end of HKD1 data");
    }
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  u16() {
    if (this.offset + 2 > this.bytes.byteLength) {
      throw new Error("Unexpected end of HKD1 data");
    }
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u32() {
    if (this.offset + 4 > this.bytes.byteLength) {
      throw new Error("Unexpected end of HKD1 data");
    }
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  slice(length) {
    if (this.offset + length > this.bytes.byteLength) {
      throw new Error("Unexpected end of HKD1 data");
    }
    const value = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }

  varint() {
    let shift = 0;
    let value = 0;
    for (;;) {
      const byte = this.u8();
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return value;
      }
      shift += 7;
      if (shift > 63) {
        throw new Error("HKD1 varint is too long");
      }
    }
  }
}

/**
 * Parse an HKD1 dictionary.
 *
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {object} parsed dictionary
 */
export function parseDictionary(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else {
    throw new TypeError("parseDictionary expects an ArrayBuffer or Uint8Array");
  }
  if (bytes.byteLength < HEADER_SIZE + 4) {
    throw new Error("HKD1 data is too short");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== MAGIC) {
    throw new Error(`Bad HKD1 magic: ${JSON.stringify(magic)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported HKD1 version: ${version}`);
  }
  const flags = view.getUint16(6, true);
  const entryCount = view.getUint32(8, true);
  const bucketCount = view.getUint32(12, true);
  const syllableCount = view.getUint16(16, true);
  const textCount = view.getUint32(18, true);
  const tonePatternCount = view.getUint16(22, true);
  const variantCount = view.getUint32(24, true);

  const expectedCrc = view.getUint32(bytes.byteLength - 4, true);
  const actualCrc = crc32(bytes.subarray(0, bytes.byteLength - 4));
  if (expectedCrc !== actualCrc) {
    throw new Error(
      `HKD1 checksum mismatch: expected ${expectedCrc.toString(16)}, got ${actualCrc.toString(16)}`
    );
  }

  const decoder = new TextDecoder("utf-8");
  const reader = new Reader(bytes);
  reader.offset = HEADER_SIZE;

  const readString = () => decoder.decode(reader.slice(reader.u8()));

  const syllables = new Array(syllableCount);
  for (let index = 0; index < syllableCount; index += 1) {
    syllables[index] = readString();
  }

  const texts = new Array(textCount);
  for (let index = 0; index < textCount; index += 1) {
    texts[index] = readString();
  }

  const tonePatterns = new Array(tonePatternCount);
  for (let index = 0; index < tonePatternCount; index += 1) {
    tonePatterns[index] = readString();
  }

  const variants = new Map();
  for (let index = 0; index < variantCount; index += 1) {
    const spelling = readString();
    const syllableId = reader.u16();
    const existing = variants.get(spelling);
    if (existing) {
      existing.push(syllableId);
    } else {
      variants.set(spelling, [syllableId]);
    }
  }

  const buckets = new Array(bucketCount);
  let flatEntryCount = 0;
  for (let index = 0; index < bucketCount; index += 1) {
    const length = reader.u8();
    const syllableIds = new Uint16Array(length);
    for (let position = 0; position < length; position += 1) {
      syllableIds[position] = reader.u16();
    }
    const count = reader.u16();
    buckets[index] = { syllableIds, entryCount: count, entries: [] };
    flatEntryCount += count;
  }
  if (flatEntryCount !== entryCount) {
    throw new Error(
      `HKD1 entry count mismatch: header=${entryCount}, buckets=${flatEntryCount}`
    );
  }

  const hasTones = (flags & FLAG_TONES) !== 0;
  const hasCommon = (flags & FLAG_COMMON) !== 0;
  const textId32 = (flags & FLAG_TEXT_ID_32) !== 0;
  const entries = new Array(entryCount);
  let entryIndex = 0;
  for (const bucket of buckets) {
    for (let index = 0; index < bucket.entryCount; index += 1) {
      const textId = textId32 ? reader.u32() : reader.u16();
      const toneId = hasTones ? reader.u16() : -1;
      const weight = reader.varint();
      const entry = { textId, toneId, weight, isCommon: false };
      bucket.entries.push(entry);
      entries[entryIndex] = entry;
      entryIndex += 1;
    }
  }

  if (hasCommon) {
    const bitset = reader.slice(Math.ceil(entryCount / 8));
    for (let index = 0; index < entryCount; index += 1) {
      entries[index].isCommon = (bitset[index >> 3] & (1 << (index & 7))) !== 0;
    }
  }

  if (reader.offset !== bytes.byteLength - 4) {
    throw new Error(
      `HKD1 trailing data: ${bytes.byteLength - 4 - reader.offset} bytes`
    );
  }

  const bucketByKey = new Map();
  for (let index = 0; index < buckets.length; index += 1) {
    bucketByKey.set(buckets[index].syllableIds.join(","), index);
  }

  let weightTotal = 0;
  let commonWeightTotal = 0;
  for (const entry of entries) {
    weightTotal += entry.weight;
    if (entry.isCommon) {
      commonWeightTotal += entry.weight;
    }
  }

  let maxVariantLength = 0;
  for (const spelling of variants.keys()) {
    if (spelling.length > maxVariantLength) {
      maxVariantLength = spelling.length;
    }
  }

  return {
    formatVersion: version,
    flags,
    syllables,
    texts,
    tonePatterns,
    variants,
    buckets,
    bucketByKey,
    entries,
    entryCount,
    bucketCount,
    variantCount,
    weightTotal,
    commonWeightTotal,
    maxVariantLength,
    hasTones,
    hasCommon,
    hasAbbreviations: (flags & FLAG_ABBREV) !== 0,
  };
}
