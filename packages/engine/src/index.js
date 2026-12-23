/**
 * Public API for the Hakka browser IME engine.
 *
 * The engine is deliberately data-driven: load one HKD1 dictionary per
 * dialect and reuse it across keystrokes.  There is no DOM dependency, so the
 * same package can run in a Web Worker, Node, or an embedding host.
 */

import {
  codeSwitchCandidates,
  hasCodeSwitchToken,
  hasToneDigitQuery,
  toneFilteredCandidates,
} from "./codeswitch.js";
import { parseDictionary } from "./data.js";
import { createGrammar } from "./grammar.js";
import { buildTextIndex, spellingsForText } from "./reverse.js";
import { parseSpellingMeta } from "./spellings.js";
import { buildSyllableEdges, normalizeInput } from "./segment.js";
import { buildTypoIndex } from "./typo.js";
import { DecayingUserCache } from "./userCache.js";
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
  DecayingUserCache,
  hasCodeSwitchToken,
  hasToneDigitQuery,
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
 *   useGrammar?: boolean,
 *   typoRecovery?: boolean,
 *   codeSwitch?: boolean,
 *   toneFilter?: boolean,
 *   useUserCache?: boolean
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
  const userCache = new DecayingUserCache(config.userCacheOptions);
  const options = {
    includeCommon: config.includeCommon ?? true,
    maxCandidates: config.maxCandidates ?? 9,
    grammar,
    useGrammar: Boolean(grammar) && (config.useGrammar ?? true),
    precedingText: "",
    typoRecovery: config.typoRecovery ?? true,
    codeSwitch: config.codeSwitch ?? true,
    toneFilter: config.toneFilter ?? true,
    useUserCache: config.useUserCache ?? false,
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

  const runCandidates = (input, overrides = {}) => {
    const merged = {
      ...options,
      getTypoIndex,
      ...overrides,
    };
    merged.userCache =
      merged.useUserCache && !userCache.isEmpty ? userCache : null;

    if (
      merged.codeSwitch &&
      hasCodeSwitchToken(input, dictionary.variants)
    ) {
      return codeSwitchCandidates(input, dictionary.variants, (seg) =>
        runCandidates(seg, { ...overrides, codeSwitch: false })
      );
    }
    if (merged.toneFilter && hasToneDigitQuery(input)) {
      return toneFilteredCandidates(
        dictionary,
        trie,
        input,
        merged,
        (stripped, subOpts) => getCandidatesWithTrie(dictionary, trie, stripped, subOpts)
      );
    }
    return getCandidatesWithTrie(dictionary, trie, input, merged);
  };

  const runDecode = (input, overrides = {}) => {
    const merged = {
      ...options,
      getTypoIndex,
      ...overrides,
    };
    merged.userCache =
      merged.useUserCache && !userCache.isEmpty ? userCache : null;

    if (
      merged.codeSwitch &&
      hasCodeSwitchToken(input, dictionary.variants)
    ) {
      const res = codeSwitchCandidates(input, dictionary.variants, (seg) =>
        runCandidates(seg, { ...overrides, codeSwitch: false })
      );
      return res.sentence ? { ...res.sentence, codeSwitched: true } : null;
    }
    if (merged.toneFilter && hasToneDigitQuery(input)) {
      const res = toneFilteredCandidates(
        dictionary,
        trie,
        input,
        merged,
        (stripped, subOpts) => getCandidatesWithTrie(dictionary, trie, stripped, subOpts)
      );
      if (res.toneFiltered && res.words.length > 0 && res.hasExactMatch) {
        const top = res.words[0];
        return {
          text: top.text,
          score: top.sortScore,
          path: [],
          toneFiltered: true,
        };
      }
      return res.sentence;
    }
    return decodeWithTrie(dictionary, trie, input, merged);
  };

  return {
    dictionary,
    trie,
    grammar,
    hasGrammar: Boolean(grammar),
    userCache,
    decode(input, overrides = {}) {
      return runDecode(input, overrides);
    },
    candidates(input, overrides = {}) {
      return runCandidates(input, overrides);
    },
    observe(text) {
      userCache.observe(text);
    },
    resetUserCache() {
      userCache.reset();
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
    setCodeSwitch(value) {
      options.codeSwitch = Boolean(value);
    },
    setToneFilter(value) {
      options.toneFilter = Boolean(value);
    },
    setUseUserCache(value) {
      options.useUserCache = Boolean(value);
    },
    getOptions() {
      return {
        includeCommon: options.includeCommon,
        maxCandidates: options.maxCandidates,
        useGrammar: options.useGrammar,
        hasGrammar: Boolean(grammar),
        typoRecovery: options.typoRecovery,
        codeSwitch: options.codeSwitch,
        toneFilter: options.toneFilter,
        useUserCache: options.useUserCache,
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
