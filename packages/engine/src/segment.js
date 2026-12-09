/**
 * Input normalisation and syllable segmentation.
 *
 * The dictionary ships a spelling -> syllable-id map (generated from the
 * schema's Rime algebra), so the runtime does not need to interpret YAML.
 *
 * Spelling metadata (optional) marks abbreviation spellings.  Like Rime's
 * syllabifier, a normal-spelling path is preferred: abbreviation edges are
 * only kept where no normal path reaches the same input position.
 */

import {
  ABBREVIATION_CREDIBILITY,
  spellingAbbrevCount,
} from "./spellings.js";

const NORMAL = 0;
const ABBREVIATION = 2;

export function normalizeInput(input) {
  return String(input ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

/**
 * Build syllable edges for a continuous input string.
 *
 * edges[start] = [{ end, syllableId, credibility, type }, ...]
 *
 * A spelling may map to more than one canonical syllable (for example `wa`
 * can be both `va` and `ua` in Huiyang), so the caller must treat this as a
 * lattice rather than a single segmentation.
 *
 * @param {string} input
 * @param {Map<string, number[]>} variants
 * @param {number} maxVariantLength
 * @param {Map<string, number>|null} [spellingMeta]
 */
export function buildSyllableEdges(
  input,
  variants,
  maxVariantLength,
  spellingMeta = null
) {
  const normalized = normalizeInput(input);
  const length = normalized.length;
  if (length === 0 || maxVariantLength <= 0) {
    return {
      normalized,
      length,
      edges: Array.from({ length: length + 1 }, () => []),
    };
  }

  const allEdges = Array.from({ length: length + 1 }, () => []);
  for (let start = 0; start < length; start += 1) {
    const remaining = length - start;
    const limit = Math.min(maxVariantLength, remaining);
    for (let span = 1; span <= limit; span += 1) {
      const spelling = normalized.slice(start, start + span);
      const syllableIds = variants.get(spelling);
      if (!syllableIds) {
        continue;
      }
      for (const syllableId of syllableIds) {
        const abbrevCount = spellingAbbrevCount(
          spellingMeta,
          spelling,
          syllableId
        );
        allEdges[start].push({
          end: start + span,
          syllableId,
          type: abbrevCount > 0 ? ABBREVIATION : NORMAL,
          credibility: abbrevCount * ABBREVIATION_CREDIBILITY,
        });
      }
    }
  }

  // One forward pass over the DAG gives the best (smallest) spelling type
  // reaching each position.  Edges that would lead to a position already
  // reachable by a more favoured type are dropped, matching Rime.
  const bestType = new Array(length + 1).fill(Infinity);
  bestType[0] = NORMAL;
  for (let start = 0; start < length; start += 1) {
    if (bestType[start] === Infinity) {
      continue;
    }
    for (const edge of allEdges[start]) {
      const candidateType = Math.max(bestType[start], edge.type);
      if (candidateType < bestType[edge.end]) {
        bestType[edge.end] = candidateType;
      }
    }
  }

  const edges = Array.from({ length: length + 1 }, () => []);
  for (let start = 0; start < length; start += 1) {
    if (bestType[start] === Infinity) {
      continue;
    }
    for (const edge of allEdges[start]) {
      if (
        bestType[edge.end] !== Infinity &&
        Math.max(bestType[start], edge.type) === bestType[edge.end]
      ) {
        edges[start].push(edge);
      }
    }
  }
  return { normalized, length, edges };
}
