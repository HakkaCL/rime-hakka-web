/**
 * Guarded inline English code-switching & optional tone-digit suffix filter.
 *
 * Both paths strictly bypass clean lowercase Hakka inputs so existing parity
 * fixtures and HakkaWiki clauses suffer zero regressions.
 */

import { normalizeInput } from "./segment.js";
import { analyze, formatReading } from "./viterbi.js";

export const ENG_LEXICON = new Set([
  "app", "api", "ai", "pdf", "usb", "wifi", "vpn", "cpu", "gpu", "ram", "ssd",
  "url", "html", "css", "json", "git", "github", "python", "node", "react",
  "apple", "iphone", "ipad", "mac", "email", "chat", "zoom", "teams", "uber",
  "metro", "hello", "sorry", "thanks", "okay", "ok", "coffee", "latte", "tea",
  "bus", "taxi", "check", "update", "meeting", "deadline", "project", "video",
  "photo", "music", "google", "wechat", "whatsapp", "youtube", "chatgpt",
  "claude", "gemini", "excel", "word", "ppt", "server", "cloud", "docker",
  "linux", "macos", "windows", "android", "ios", "line", "fb", "ig", "gps",
  "qr", "atm", "tv", "pc", "id", "vip", "pro", "max", "mini", "air", "error",
  "bug", "fix", "push", "pull", "commit", "merge", "deploy", "test", "data",
  "model",
]);

function isEnglishToken(token, variants) {
  const low = token.toLowerCase();
  if (!ENG_LEXICON.has(low)) {
    return false;
  }
  if (/^[A-Z]{2,5}$/.test(token)) {
    return true;
  }
  if (low.length <= 2 && variants.has(low)) {
    return false;
  }
  return !variants.has(low);
}

/**
 * Return true only if at least one whitespace-delimited token is a guarded
 * inline English word/acronym that should pass through verbatim.
 */
export function hasCodeSwitchToken(input, variants) {
  const raw = String(input ?? "").trim();
  if (!raw) {
    return false;
  }
  const tokens = raw.split(/\s+/);
  for (const token of tokens) {
    if (isEnglishToken(token, variants)) {
      return true;
    }
  }
  return false;
}

/**
 * Split input into alternating Hakka runs and literal English tokens, decode
 * each Hakka run through `decodeFn`, and join verbatim.
 */
export function codeSwitchCandidates(input, variants, candidatesFn) {
  const tokens = String(input ?? "").trim().split(/\s+/).filter(Boolean);
  const parts = [];
  let hakkaBuf = [];
  let anyTypo = false;

  const flush = () => {
    if (!hakkaBuf.length) {
      return;
    }
    const seg = hakkaBuf.join(" ");
    const res = candidatesFn(seg);
    if (res?.typoRecovered) {
      anyTypo = true;
    }
    parts.push(res?.sentence?.text ?? res?.words?.[0]?.text ?? seg);
    hakkaBuf = [];
  };

  for (const token of tokens) {
    if (isEnglishToken(token, variants)) {
      flush();
      parts.push(token);
    } else {
      hakkaBuf.push(token);
    }
  }
  flush();

  const text = parts.join("");
  return {
    input: String(input ?? "").trim(),
    sentence: text ? { text, score: 0, path: [] } : null,
    words: [],
    groups: [],
    segments: [],
    segment: null,
    preedit: tokens.join(" "),
    reach: 0,
    hasExactMatch: false,
    typoRecovered: anyTypo,
    codeSwitched: true,
  };
}

/**
 * Return true iff at least one whitespace-delimited syllable token ends in [1-8].
 */
export function hasToneDigitQuery(input) {
  const raw = String(input ?? "").trim();
  if (!raw || !/[1-8]/.test(raw)) {
    return false;
  }
  return raw
    .split(/\s+/)
    .some((tok) => /^[a-z]+[1-8]$/i.test(tok));
}

function parseToneQuery(input) {
  const tokens = String(input ?? "").trim().split(/\s+/).filter(Boolean);
  const tones = [];
  const strippedTokens = [];
  for (const tok of tokens) {
    const m = tok.match(/^([a-z]+)([1-8])$/i);
    if (m) {
      strippedTokens.push(m[1].toLowerCase());
      tones.push(m[2]);
    } else {
      strippedTokens.push(tok);
      tones.push("0");
    }
  }
  return {
    stripped: strippedTokens.join(" "),
    strippedTokens,
    tones,
  };
}

function readingMatchesTones(reading, tones) {
  if (!reading) {
    return false;
  }
  const rParts = reading.split(/\s+/);
  if (rParts.length !== tones.length) {
    return false;
  }
  for (let i = 0; i < tones.length; i += 1) {
    if (tones[i] !== "0" && !rParts[i].endsWith(tones[i])) {
      return false;
    }
  }
  return true;
}

function decodeToneConstrainedSentence(
  dictionary,
  trie,
  strippedTokens,
  tones,
  options
) {
  const includeCommon = options.includeCommon ?? true;
  const grammar = options.useGrammar ? options.grammar : null;
  const stripped = strippedTokens.join(" ");
  const analysis = analyze(dictionary, trie, stripped);
  if (analysis.length === 0 || analysis.wordEdges[0].length === 0) {
    return null;
  }

  // Build char-position -> requested tone digit map for exact token boundaries
  const posToSylIdx = new Map();
  let cursor = 0;
  for (let i = 0; i < strippedTokens.length; i += 1) {
    const len = normalizeInput(strippedTokens[i]).length;
    if (len > 0) {
      posToSylIdx.set(cursor, i);
      cursor += len;
    }
  }

  const K_LOG_TOTAL = Math.log(1e8);
  const K_GRAMMAR_PENALTY = -13.815510557964274;
  const BEAM = 7;
  const states = new Map();
  states.set(0, new Map([["", { prev: null, entry: null, start: 0, end: 0, weight: 0 }]]));

  for (let start = 0; start < analysis.length; start += 1) {
    const st = states.get(start);
    const we = analysis.wordEdges[start];
    if (!st || !we || !we.length) {
      continue;
    }
    const sylStartIdx = posToSylIdx.get(start);
    const top = Array.from(st.values())
      .sort((a, b) => b.weight - a.weight)
      .slice(0, BEAM);
    for (const [end, bucketId, credibility = 0] of we) {
      const bucket = dictionary.buckets[bucketId];
      const expectedLen = bucket.syllableIds.length;
      const toneSlice =
        sylStartIdx !== undefined && sylStartIdx + expectedLen <= tones.length
          ? tones.slice(sylStartIdx, sylStartIdx + expectedLen)
          : null;
      const isRear = end === analysis.length;
      for (const entry of bucket.entries) {
        if (!includeCommon && entry.isCommon) {
          continue;
        }
        if (toneSlice && toneSlice.some((t) => t !== "0")) {
          const reading = formatReading(dictionary, bucket, entry);
          if (!readingMatchesTones(reading, toneSlice)) {
            continue;
          }
        }
        const text = dictionary.texts[entry.textId];
        for (const cand of top) {
          const ctx = cand.entry
            ? cand.prev?.entry
              ? cand.prev.entry.text + cand.entry.text
              : cand.entry.text
            : "";
          const gScore = grammar
            ? grammar.query(ctx, text, isRear)
            : K_GRAMMAR_PENALTY;
          const weight =
            cand.weight +
            Math.log(Math.max(1, entry.weight)) -
            K_LOG_TOTAL +
            credibility +
            gScore;
          let target = states.get(end);
          if (!target) {
            target = new Map();
            states.set(end, target);
          }
          const key = grammar ? text : "";
          const prev = target.get(key);
          if (!prev || weight > prev.weight) {
            target.set(key, {
              prev: cand,
              entry: { bucketId, entry, text },
              start,
              end,
              weight,
            });
          }
        }
      }
    }
  }

  const fin = states.get(analysis.length);
  if (!fin || !fin.size) {
    return null;
  }
  let best = null;
  for (const line of fin.values()) {
    if (!best || line.weight > best.weight) {
      best = line;
    }
  }
  if (!best) {
    return null;
  }
  const lines = [];
  for (let c = best; c && c.entry; c = c.prev) {
    lines.push(c);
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
 * Filter candidate list (and multi-syllable sentence decoding) by optional
 * trailing tone digits (`1`-`8`).
 */
export function toneFilteredCandidates(
  dictionary,
  trie,
  input,
  options,
  baseCandidatesFn
) {
  const { stripped, strippedTokens, tones } = parseToneQuery(input);
  const maxOut = options.maxCandidates ?? 9;
  const base = baseCandidatesFn(stripped, {
    ...options,
    maxCandidates: Math.max(maxOut, 200),
  });
  if (!dictionary.hasTones) {
    return {
      ...base,
      words: base.words.slice(0, maxOut),
      toneFiltered: false,
    };
  }

  const strippedLen = normalizeInput(stripped).length;
  const exactToned = [];
  const seen = new Set();

  for (const group of base.groups) {
    if (group.end !== strippedLen) {
      continue;
    }
    for (const cand of group.candidates) {
      if (readingMatchesTones(cand.reading, tones) && !seen.has(cand.text)) {
        seen.add(cand.text);
        exactToned.push(cand);
      }
    }
  }

  const filteredGroups = base.groups.map((group) => {
    if (group.end === strippedLen) {
      const kept = group.candidates.filter((c) =>
        readingMatchesTones(c.reading, tones)
      );
      return {
        ...group,
        candidates: kept.slice(0, maxOut),
      };
    }
    return group;
  });

  if (exactToned.length > 0) {
    return {
      ...base,
      words: exactToned.slice(0, maxOut),
      groups: filteredGroups.filter((g) => g.candidates.length > 0),
      segments:
        (filteredGroups.find((g) => g.candidates.length > 0)?.candidates) ??
        base.segments,
      toneFiltered: true,
    };
  }

  const tonedSentence = decodeToneConstrainedSentence(
    dictionary,
    trie,
    strippedTokens,
    tones,
    options
  );
  return {
    ...base,
    sentence: tonedSentence ?? base.sentence,
    words: tonedSentence ? [] : base.words.slice(0, maxOut),
    toneFiltered: Boolean(tonedSentence),
  };
}
