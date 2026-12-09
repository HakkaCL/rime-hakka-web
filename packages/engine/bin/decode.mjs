#!/usr/bin/env node
/**
 * Tiny debugging CLI for the engine.
 *
 *   node packages/engine/bin/decode.mjs \
 *     --data apps/web/public/data/hakka_huiyang.bin \
 *     --input "ngai he hag ga ngin"
 */

import { readFile } from "node:fs/promises";
import { createEngine } from "../src/index.js";

function usageAndExit(message) {
  if (message) {
    console.error(`error: ${message}`);
  }
  console.error(
    "usage: decode.mjs --data <file.bin> [--no-common] [--json] --input <text> [--input <text> ...]"
  );
  process.exit(2);
}

const args = process.argv.slice(2);
let dataPath = null;
let includeCommon = true;
let json = false;
const inputs = [];

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--data") {
    dataPath = args[++index];
  } else if (arg === "--input") {
    inputs.push(args[++index]);
  } else if (arg === "--no-common") {
    includeCommon = false;
  } else if (arg === "--json") {
    json = true;
  } else if (arg === "--help" || arg === "-h") {
    usageAndExit();
  } else {
    usageAndExit(`unknown argument: ${arg}`);
  }
}

if (!dataPath) {
  usageAndExit("--data is required");
}
if (inputs.length === 0) {
  usageAndExit("at least one --input is required");
}

const bytes = await readFile(dataPath);
const engine = createEngine({ data: bytes, includeCommon });

const results = inputs.map((input) => {
  const candidates = engine.candidates(input, { maxCandidates: 12 });
  return {
    input,
    normalized: candidates.input,
    sentence: candidates.sentence
      ? {
          text: candidates.sentence.text,
          reading: engine.formatSentence(candidates.sentence.path),
          score: candidates.sentence.score,
        }
      : null,
    words: candidates.words.map((word) => ({
      text: word.text,
      reading: word.reading,
      weight: word.weight,
      common: word.isCommon,
    })),
  };
});

if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const result of results) {
    console.log(`input: ${result.input}`);
    if (result.sentence) {
      console.log(
        `  sentence: ${result.sentence.text}  [${result.sentence.reading}]`
      );
    } else {
      console.log("  sentence: (no complete decode)");
    }
    if (result.words.length > 0) {
      console.log(
        `  words: ${result.words
          .map((word) => `${word.text}[${word.reading}]`)
          .join("  ")}`
      );
    }
    console.log("");
  }
}
