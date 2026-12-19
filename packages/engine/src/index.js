/**
 * Public API for the Hakka browser IME engine.
 *
 * The engine is deliberately data-driven: load one HKD1 dictionary per
 * dialect and reuse it across keystrokes.  There is no DOM dependency, so the
 * same package can run in a Web Worker, Node, or an embedding host.
 */

import { parseDictionary } from "./data.js";
import { createGrammar } from "./grammar.js";
import { buildTextIndex, spellingsForText } from "./reverse.js";
import { parseSpellingMeta } from "./spellings.js";
import { buildSyllableEdges, normalizeInput } from "./segment.js";
import { buildTypoIndex } from "./typo.js";
import {
  analyze,
  buildBucketTrie,
  decode as decodeWithTrie,
  formatReading,
  formatSentence,
  getCandidates as getCandidatesWithTrie,
} from "./viterbi.js";

export {
  parseDictionary,
  createGrammar,
  buildSyllableEdges,
  buildTypoIndex,
  normalizeInput,
  analyze,
  buildBucketTrie,
  formatReading,
  formatSentence,
};

/**
 * @param {{
 *   data: ArrayBuffer|Uint8Array,
 *   grammar?: ArrayBuffer|Uint8Array|null,
 *   grammarConfig?: object,
 *   spellings?: object|string|ArrayBuffer|Uint8Array,
 *   includeCommon?: boolean,
 *   maxCandidates?: number,
 *   useGrammar?: boolean
 * }} config
 */
export function createEngine(config) {
  if (!config || !config.data) {
    throw new TypeError("createEngine requires { data }");
  }
  const dictionary = parseDictionary(config.data);
  dictionary.spellings = config.spellings
    ? parseSpellingMeta(config.spellings)
    : null;
  const trie = buildBucketTrie(dictionary);
  const grammar = config.grammar
    ? createGrammar(config.grammar, config.grammarConfig)
    : null;
  const options = {
    includeCommon: config.includeCommon ?? true,
    maxCandidates: config.maxCandidates ?? 9,
    grammar,
    useGrammar: Boolean(grammar) && (config.useGrammar ?? true),
    precedingText: "",
    typoRecovery: config.typoRecovery ?? true,
  };
  let textIndex = null;
  let typoIndex = null;
  const getTextIndex = () => {
    if (!textIndex) {
      textIndex = buildTextIndex(dictionary);
    }
    return textIndex;
  };
  const getTypoIndex = () => {
    if (!typoIndex) {
      typoIndex = buildTypoIndex(dictionary.variants);
    }
    return typoIndex;
  };

  return {
    dictionary,
    trie,
    grammar,
    hasGrammar: Boolean(grammar),
    decode(input, overrides = {}) {
      return decodeWithTrie(dictionary, trie, input, {
        ...options,
        getTypoIndex,
        ...overrides,
      });
    },
    candidates(input, overrides = {}) {
      return getCandidatesWithTrie(dictionary, trie, input, {
        ...options,
        getTypoIndex,
        ...overrides,
      });
    },
    setIncludeCommon(value) {
      options.includeCommon = Boolean(value);
    },
    setUseGrammar(value) {
      options.useGrammar = Boolean(grammar) && Boolean(value);
    },
    setPrecedingText(value) {
      options.precedingText = String(value ?? "");
    },
    setTypoRecovery(value) {
      options.typoRecovery = Boolean(value);
    },
    getOptions() {
      return {
        includeCommon: options.includeCommon,
        maxCandidates: options.maxCandidates,
        useGrammar: options.useGrammar,
        hasGrammar: Boolean(grammar),
        typoRecovery: options.typoRecovery,
      };
    },
    formatReading(bucketId, entry) {
      return formatReading(dictionary, dictionary.buckets[bucketId], entry);
    },
    formatSentence(path) {
      return formatSentence(dictionary, path);
    },
    spellingsForText(text, lookupOptions = {}) {
      return spellingsForText(
        dictionary,
        getTextIndex(),
        text,
        lookupOptions
      );
    },
  };
}
