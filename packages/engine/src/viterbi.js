/**
 * Unigram Viterbi decoding over the syllable lattice.
 *
 * This mirrors Rime's `script_translator` unigram path: for each syllable
 * span, only the highest-weight dictionary entry on that span is needed for
 * the best sentence.  Candidate generation still exposes every entry in the
 * bucket.
 */

import { buildSyllableEdges } from "./segment.js";

/**
 * Build a trie over bucket syllable sequences.  The trie is built once per
 * dictionary and reused for every keystroke.
 */
export function buildBucketTrie(dictionary) {
  const root = { children: new Map(), bucketId: -1 };
  for (let bucketId = 0; bucketId < dictionary.buckets.length; bucketId += 1) {
    const bucket = dictionary.buckets[bucketId];
    let node = root;
    for (const syllableId of bucket.syllableIds) {
      let child = node.children.get(syllableId);
      if (!child) {
        child = { children: new Map(), bucketId: -1 };
        node.children.set(syllableId, child);
      }
      node = child;
    }
    node.bucketId = bucketId;
  }
  return root;
}

function collectWordEdges(edges, length, trie) {
  const wordEdges = Array.from({ length: length + 1 }, () => []);
  for (let start = 0; start < length; start += 1) {
    if (edges[start].length === 0) {
      continue;
    }
    const best = new Map();
    const stack = [[trie, start, 0]];
    while (stack.length > 0) {
      const [node, position, credibility] = stack.pop();
      if (node.bucketId >= 0) {
        const key = `${position}:${node.bucketId}`;
        const previous = best.get(key);
        if (!previous || credibility > previous.credibility) {
          best.set(key, {
            end: position,
            bucketId: node.bucketId,
            credibility,
          });
        }
      }
      const outgoing = edges[position];
      if (!outgoing || outgoing.length === 0) {
        continue;
      }
      for (const edge of outgoing) {
        const child = node.children.get(edge.syllableId);
        if (child) {
          stack.push([
            child,
            edge.end,
            credibility + (edge.credibility || 0),
          ]);
        }
      }
    }
    for (const item of best.values()) {
      wordEdges[start].push([item.end, item.bucketId, item.credibility]);
    }
  }
  return wordEdges;
}

/**
 * @param {object} dictionary
 * @param {object} trie
 * @param {string} input
 * @returns {{normalized: string, length: number, edges: any[], wordEdges: any[]}}
 */
export function analyze(dictionary, trie, input) {
  const { normalized, length, edges } = buildSyllableEdges(
    input,
    dictionary.variants,
    dictionary.maxVariantLength,
    dictionary.spellings ?? null
  );
  const wordEdges = collectWordEdges(edges, length, trie);
  return { normalized, length, edges, wordEdges };
}

// librime normalizes dictionary entries by log(1e8) in DictEntryIterator, and
// Grammar::Evaluate adds log(1e-6) when no grammar is loaded.
const K_LOG_TOTAL = Math.log(1e8);
const K_GRAMMAR_PENALTY = -13.815510557964274;

function firstAllowedEntry(bucket, includeCommon) {
  for (const entry of bucket.entries) {
    if (!includeCommon && entry.isCommon) {
      continue;
    }
    return entry;
  }
  return null;
}

function reconstructPath(state) {
  const path = [];
  for (let cursor = state; cursor && cursor.entry; cursor = cursor.previous) {
    path.push({
      start: cursor.start,
      end: cursor.end,
      bucketId: cursor.bucketId,
      entry: cursor.entry,
    });
  }
  path.reverse();
  return path;
}

/**
 * Run the unigram DP over an analyzed input.
 *
 * @returns {{states: any[]}}
 */
function decodeStates(dictionary, analysis, includeCommon) {
  const { length, wordEdges } = analysis;
  const states = new Array(length + 1).fill(null);
  states[0] = {
    score: 0,
    text: "",
    start: 0,
    end: 0,
    bucketId: -1,
    entry: null,
    previous: null,
  };

  for (let start = 0; start < length; start += 1) {
    const state = states[start];
    if (!state) {
      continue;
    }
    for (const [end, bucketId, credibility = 0] of wordEdges[start]) {
      const bucket = dictionary.buckets[bucketId];
      const entry = firstAllowedEntry(bucket, includeCommon);
      if (!entry) {
        continue;
      }
      const text = state.text + dictionary.texts[entry.textId];
      const score =
        state.score +
        Math.log(Math.max(1, entry.weight)) -
        K_LOG_TOTAL +
        credibility +
        K_GRAMMAR_PENALTY;
      const previous = states[end];
      if (
        previous === null ||
        score > previous.score + 1e-12 ||
        (Math.abs(score - previous.score) <= 1e-12 && text < previous.text)
      ) {
        states[end] = {
          score,
          text,
          start,
          end,
          bucketId,
          entry,
          previous: state,
        };
      }
    }
  }

  return { states };
}

/**
 * Build a Rime-like word graph: start -> end -> dictionary entries.
 */
function buildWordGraph(dictionary, analysis, includeCommon) {
  const graph = new Map();
  const { wordEdges } = analysis;
  for (let start = 0; start < wordEdges.length; start += 1) {
    const edges = wordEdges[start];
    if (!edges || edges.length === 0) {
      continue;
    }
    const byEnd = new Map();
    for (const [end, bucketId, credibility = 0] of edges) {
      const bucket = dictionary.buckets[bucketId];
      let entries = byEnd.get(end);
      if (!entries) {
        entries = [];
        byEnd.set(end, entries);
      }
      for (const entry of bucket.entries) {
        if (!includeCommon && entry.isCommon) {
          continue;
        }
        entries.push({
          bucketId,
          entry,
          text: dictionary.texts[entry.textId],
          weight: entry.weight,
          credibility,
        });
      }
    }
    if (byEnd.size > 0) {
      graph.set(start, byEnd);
    }
  }
  return graph;
}

/**
 * Rime's Poet::MakeSentence with a grammar model: a beam search keyed by the
 * last word text, keeping up to 7 lines per end position.
 */
function decodeGrammarSentence(dictionary, analysis, grammar, options = {}) {
  const includeCommon = options.includeCommon ?? true;
  const precedingText = options.precedingText ?? "";
  const totalLength = analysis.length;
  if (totalLength === 0) {
    return null;
  }
  const graph = buildWordGraph(dictionary, analysis, includeCommon);
  if (graph.size === 0) {
    return null;
  }

  const BEAM = 7;
  const states = new Map();
  const empty = { predecessor: null, entry: null, start: 0, end: 0, weight: 0 };
  states.set(0, new Map([["", empty]]));
  const starts = Array.from(graph.keys()).sort((left, right) => left - right);

  for (const start of starts) {
    const state = states.get(start);
    if (!state) {
      continue;
    }
    const top = Array.from(state.values())
      .sort((left, right) => right.weight - left.weight)
      .slice(0, BEAM);
    for (const candidate of top) {
      const context = candidate.entry
        ? candidate.predecessor?.entry
          ? candidate.predecessor.entry.text + candidate.entry.text
          : candidate.entry.text
        : precedingText;
      for (const [end, entries] of graph.get(start)) {
        if (start === 0 && end === totalLength) {
          continue; // exclude a single word from the sentence result
        }
        const isRear = end === totalLength;
        for (const item of entries) {
          const weight =
            candidate.weight +
            Math.log(Math.max(1, item.weight)) -
            K_LOG_TOTAL +
            (item.credibility || 0) +
            grammar.query(context, item.text, isRear);
          let target = states.get(end);
          if (!target) {
            target = new Map();
            states.set(end, target);
          }
          const existing = target.get(item.text);
          if (!existing || weight > existing.weight) {
            target.set(item.text, {
              predecessor: candidate,
              entry: item,
              start,
              end,
              weight,
            });
          }
        }
      }
    }
  }

  const finalState = states.get(totalLength);
  if (!finalState || finalState.size === 0) {
    return null;
  }
  let best = null;
  for (const line of finalState.values()) {
    if (!best || line.weight > best.weight) {
      best = line;
    }
  }
  if (!best) {
    return null;
  }

  const lines = [];
  for (let cursor = best; cursor && cursor.entry; cursor = cursor.predecessor) {
    lines.push(cursor);
  }
  lines.reverse();

  let text = "";
  const path = [];
  for (const line of lines) {
    text += line.entry.text;
    path.push({
      start: line.start,
      end: line.end,
      bucketId: line.entry.bucketId,
      entry: line.entry.entry,
    });
  }
  return { text, score: best.weight, path };
}

/**
 * Decode an input string to the best sentence.
 *
 * @param {object} dictionary
 * @param {object} trie
 * @param {string} input
 * @param {{includeCommon?: boolean}} [options]
 * @returns {{text: string, score: number, path: any[]} | null}
 */
export function decode(dictionary, trie, input, options = {}) {
  const includeCommon = options.includeCommon ?? true;
  const analysis = analyze(dictionary, trie, input);
  if (analysis.length === 0 || analysis.wordEdges[0].length === 0) {
    return null;
  }
  const useGrammar = Boolean(options.grammar) && (options.useGrammar ?? true);
  if (useGrammar) {
    return decodeGrammarSentence(dictionary, analysis, options.grammar, {
      ...options,
      includeCommon,
    });
  }
  const { states } = decodeStates(dictionary, analysis, includeCommon);
  const finalState = states[analysis.length];
  if (!finalState) {
    return null;
  }
  return {
    text: finalState.text,
    score: finalState.score,
    path: reconstructPath(finalState),
  };
}

/**
 * Format an entry's toned reading, e.g. `ngai2 he5`.
 */
export function formatReading(dictionary, bucket, entry) {
  if (entry.toneId < 0) {
    return "";
  }
  const pattern = dictionary.tonePatterns[entry.toneId] ?? "";
  const parts = [];
  for (let index = 0; index < bucket.syllableIds.length; index += 1) {
    const syllable = dictionary.syllables[bucket.syllableIds[index]];
    const tone = pattern[index] && pattern[index] !== "0" ? pattern[index] : "";
    parts.push(`${syllable}${tone}`);
  }
  return parts.join(" ");
}

function entryView(dictionary, bucketId, entry, credibility = 0) {
  const bucket = dictionary.buckets[bucketId];
  return {
    text: dictionary.texts[entry.textId],
    reading: formatReading(dictionary, bucket, entry),
    weight: entry.weight,
    credibility,
    sortScore: Math.log(Math.max(1, entry.weight)) + credibility,
    isCommon: entry.isCommon,
    bucketId,
    entry,
  };
}

/**
 * Return the best sentence and the exact full-input word candidates.
 *
 * Partial-input completion will be layered on top of this in a later
 * milestone; the core decoder is deliberately small and testable.
 */
export function getCandidates(dictionary, trie, input, options = {}) {
  const includeCommon = options.includeCommon ?? true;
  const maxCandidates = options.maxCandidates ?? 9;
  const analysis = analyze(dictionary, trie, input);
  const { states } = decodeStates(dictionary, analysis, includeCommon);

  const finalState = analysis.length > 0 ? states[analysis.length] : null;
  const unigramSentence = finalState
    ? {
        text: finalState.text,
        score: finalState.score,
        path: reconstructPath(finalState),
      }
    : null;

  // The furthest position reachable by a valid path.  If the whole input
  // cannot be decoded, this still lets the UI offer candidates for the first
  // segment so the typist can continue one syllable at a time.
  let reach = 0;
  for (let index = analysis.length; index >= 0; index -= 1) {
    if (states[index]) {
      reach = index;
      break;
    }
  }
  const prefixPath = reach > 0 ? reconstructPath(states[reach]) : [];

  const words = [];
  const seen = new Set();
  for (const [end, bucketId, credibility = 0] of analysis.wordEdges[0] ?? []) {
    if (end !== analysis.length) {
      continue;
    }
    const bucket = dictionary.buckets[bucketId];
    for (const entry of bucket.entries) {
      if (!includeCommon && entry.isCommon) {
        continue;
      }
      const view = entryView(dictionary, bucketId, entry, credibility);
      if (seen.has(view.text)) {
        continue;
      }
      seen.add(view.text);
      words.push(view);
    }
  }
  words.sort((left, right) => {
    if (right.sortScore !== left.sortScore) {
      return right.sortScore - left.sortScore;
    }
    return left.text < right.text ? -1 : left.text > right.text ? 1 : 0;
  });

  const useGrammar = Boolean(options.grammar) && (options.useGrammar ?? true);
  const sentence = useGrammar
    ? words.length > 0
      ? null // Rime suppresses sentence-making when a full phrase is reliable
      : decodeGrammarSentence(dictionary, analysis, options.grammar, {
          ...options,
          includeCommon,
        })
    : unigramSentence;

  // Candidate groups keyed by the first spelling.  Rime shows the exact
  // full-input words first, then homophones for the longest possible first
  // syllable, then shorter spellings.  Returning every group lets the host
  // page through the menu exactly like Rime.
  const groups = [];
  const firstEnds = new Set();
  for (const [end] of analysis.wordEdges[0] ?? []) {
    firstEnds.add(end);
  }
  for (const end of [...firstEnds].sort((left, right) => right - left)) {
    const candidates = [];
    const seenGroup = new Set();
    for (const [edgeEnd, bucketId, credibility = 0] of analysis.wordEdges[0] ?? []) {
      if (edgeEnd !== end) {
        continue;
      }
      const bucket = dictionary.buckets[bucketId];
      for (const entry of bucket.entries) {
        if (!includeCommon && entry.isCommon) {
          continue;
        }
        const view = entryView(dictionary, bucketId, entry, credibility);
        if (seenGroup.has(view.text)) {
          continue;
        }
        seenGroup.add(view.text);
        candidates.push({
          ...view,
          segmentEnd: end,
          remaining: analysis.normalized.slice(end),
        });
      }
    }
    if (!candidates.length) {
      continue;
    }
    candidates.sort((left, right) => {
      if (right.sortScore !== left.sortScore) {
        return right.sortScore - left.sortScore;
      }
      return left.text < right.text ? -1 : left.text > right.text ? 1 : 0;
    });
    groups.push({
      spelling: analysis.normalized.slice(0, end),
      end,
      remaining: analysis.normalized.slice(end),
      reading: candidates[0]?.reading ?? "",
      candidates: candidates.slice(0, maxCandidates),
    });
  }

  const primary = groups[0] ?? null;
  const segments = primary?.candidates ?? [];
  const segment = primary
    ? {
        start: 0,
        end: primary.end,
        spelling: primary.spelling,
        reading: primary.reading,
        remaining: primary.remaining,
      }
    : null;
  const preedit = formatPreedit(
    dictionary,
    analysis,
    sentence?.path ?? prefixPath,
    analysis.normalized
  );

  return {
    input: analysis.normalized,
    sentence,
    words: words.slice(0, maxCandidates),
    groups,
    segments,
    segment,
    preedit,
    reach,
    hasExactMatch: words.length > 0,
  };
}

/**
 * Split a decoded word step back into its syllable spellings.
 */
function splitStepSpellings(dictionary, analysis, step) {
  const bucket = dictionary.buckets[step.bucketId];
  const input = analysis.normalized;
  const ids = bucket.syllableIds;
  const visit = (position, index) => {
    if (index === ids.length) {
      return position === step.end ? [] : null;
    }
    const edges = (analysis.edges[position] ?? []).filter(
      (edge) => edge.syllableId === ids[index] && edge.end <= step.end
    );
    edges.sort((left, right) => right.end - left.end);
    for (const edge of edges) {
      const rest = visit(edge.end, index + 1);
      if (rest) {
        return [input.slice(position, edge.end), ...rest];
      }
    }
    return null;
  };
  return visit(step.start, 0) ?? [input.slice(step.start, step.end)];
}

/**
 * Format the input as Rime's spaced preedit, using the best decoded path.
 */
function formatPreedit(dictionary, analysis, path, input) {
  if (!path || path.length === 0) {
    return input;
  }
  const parts = [];
  for (const step of path) {
    parts.push(...splitStepSpellings(dictionary, analysis, step));
  }
  let position = path[path.length - 1].end;
  while (position < input.length) {
    const edges = (analysis.edges[position] ?? []).filter(
      (edge) => edge.end <= input.length
    );
    edges.sort((left, right) => right.end - left.end);
    if (!edges.length) {
      parts.push(input.slice(position));
      break;
    }
    const edge = edges[0];
    parts.push(input.slice(position, edge.end));
    position = edge.end;
  }
  return parts.join(" ");
}

export function formatSentence(dictionary, path) {
  return path
    .map((step) => {
      const bucket = dictionary.buckets[step.bucketId];
      return formatReading(dictionary, bucket, step.entry);
    })
    .filter(Boolean)
    .join(" ");
}
