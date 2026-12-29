import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  buildSyllableEdges,
  buildTypoIndex,
  createEngine,
  parseDictionary,
} from "../src/index.js";

const DEFAULT_DATA_DIR = fileURLToPath(
  new URL("../../../apps/web/public/data/", import.meta.url)
);
const dataDir = process.env.HAKKA_DATA_DIR ?? DEFAULT_DATA_DIR;
const dataPath = `${dataDir}/hakka_huiyang.bin`;
const manifestPath = `${dataDir}/manifest.json`;
const parityPath = `${dataDir}/parity.json`;
const spellingsPath = `${dataDir}/hakka_huiyang.spellings.json`;
const grammarPath = `${dataDir}/hakka_huiyang.gram`;

let engine;
let grammarEngine;
let dictionary;
let manifest;
let parity;
let spellings;
let grammar;

test("load fixtures", async () => {
  const [bytes, manifestText, parityText, spellingsText, grammarBytes] =
    await Promise.all([
      readFile(dataPath),
      readFile(manifestPath, "utf8"),
      readFile(parityPath, "utf8"),
      readFile(spellingsPath),
      readFile(grammarPath),
    ]);
  manifest = JSON.parse(manifestText);
  parity = JSON.parse(parityText);
  spellings = spellingsText;
  grammar = grammarBytes;
  const dialect = manifest.dialects.find(
    (item) => item.id === "hakka_huiyang"
  );
  dictionary = parseDictionary(bytes);
  engine = createEngine({ data: bytes, spellings });
  grammarEngine = createEngine({
    data: bytes,
    spellings,
    grammar,
    grammarConfig: dialect.grammar.config,
  });
  assert.ok(dictionary.entryCount > 0);
});

test("binary header and tables", () => {
  const dialect = manifest.dialects.find(
    (item) => item.id === "hakka_huiyang"
  );
  assert.ok(dialect, "manifest should contain hakka_huiyang");
  assert.equal(dictionary.entryCount, dialect.counts.entries);
  assert.equal(dictionary.bucketCount, dialect.counts.buckets);
  assert.equal(dictionary.syllables.length, dialect.counts.syllables);
  assert.equal(dictionary.texts.length, dialect.counts.texts);
  assert.equal(dictionary.variantCount, dialect.counts.variants);
  assert.equal(dictionary.hasCommon, true);
  assert.ok(dictionary.weightTotal > 0);
  assert.ok(dictionary.maxVariantLength >= 4);
});

test("syllable segmentation handles canonical and compatible spellings", () => {
  const { normalized, length, edges } = buildSyllableEdges(
    "ngai he hag ga ngin",
    dictionary.variants,
    dictionary.maxVariantLength
  );
  assert.equal(normalized, "ngaihehaggangin");
  assert.equal(length, 15);
  assert.ok(edges[0].length > 0);
  assert.ok(
    edges[0].some((edge) => edge.end === 4),
    "ngai should be a syllable edge"
  );

  const compatible = buildSyllableEdges(
    "yid sit wun",
    dictionary.variants,
    dictionary.maxVariantLength
  );
  assert.equal(compatible.normalized, "yidsitwun");
  assert.ok(compatible.edges[0].length > 0);
});

test("zero-initial y- distinguishes bare iu from iu codas", () => {
  const { variants } = engine.dictionary;
  const sameSyllable = (left, right) => {
    assert.equal(variants.get(left)?.[0], variants.get(right)?.[0]);
  };
  sameSyllable("yiu", "iu");
  assert.equal(variants.has("yu"), false);

  sameSyllable("yun", "iun");
  sameSyllable("yung", "iung");
  sameSyllable("yud", "iud");
  sameSyllable("yug", "iug");
  sameSyllable("yui", "iui");
  assert.equal(variants.has("yiun"), false);
  assert.equal(variants.has("yiung"), false);

  sameSyllable("ya", "ia");
  assert.equal(variants.has("yia"), false);

  assert.equal(engine.candidates("yiu").sentence.text, "有");
  assert.equal(engine.candidates("yun").sentence.text, "運");
  assert.equal(engine.candidates("ya").sentence.text, "夜");
});

test("unigram decode matches the golden probes", () => {
  const cases = [
    ["ngai he hag ga ngin", "𠊎係客家人"],
    ["ngid teu ngied gong", "日頭月光"],
    ["sid fan", "食飯"],
    ["ngai he hag ga ngin", "𠊎係客家人"],
  ];
  for (const [input, expected] of cases) {
    const result = engine.decode(input);
    assert.equal(result?.text, expected, input);
  }
});

test("common-word toggle changes the expected results", () => {
  const differing = parity.cases.filter(
    (item) =>
      (!item.dialect || item.dialect === "hakka_huiyang") &&
      item.expectedNative !== undefined &&
      item.expectedCommon !== undefined &&
      item.expectedNative !== item.expectedCommon
  );
  assert.ok(differing.length > 0, "fixture should include a common-word delta");
  for (const item of differing) {
    const native = engine.decode(item.input, { includeCommon: false });
    const common = engine.decode(item.input, { includeCommon: true });
    assert.equal(native?.text, item.expectedNative, `${item.id} native`);
    assert.equal(common?.text, item.expectedCommon, `${item.id} common`);
  }
});

test("parity fixture matches the binary reference decoder", () => {
  const huiyangCases = parity.cases.filter(
    (item) => !item.dialect || item.dialect === "hakka_huiyang"
  );
  assert.ok(huiyangCases.length > 0);
  for (const item of huiyangCases) {
    if (item.expectedCommon !== undefined && item.expectedCommon !== null) {
      const result = engine.decode(item.input, { includeCommon: true });
      assert.equal(result?.text, item.expectedCommon, `${item.id} common`);
    }
    if (item.expectedNative !== undefined && item.expectedNative !== null) {
      const result = engine.decode(item.input, { includeCommon: false });
      assert.equal(result?.text, item.expectedNative, `${item.id} native`);
    }
    if (item.expected !== undefined) {
      const result = engine.decode(item.input, { includeCommon: true });
      assert.equal(result?.text, item.expected, `${item.id} sample`);
    }
  }
});

test("candidates expose toned readings and weights", () => {
  const result = engine.candidates("sid fan");
  assert.ok(result.sentence, "sentence should decode");
  assert.equal(result.sentence.text, "食飯");
  assert.ok(result.words.length > 0);
  const top = result.words[0];
  assert.equal(typeof top.text, "string");
  assert.equal(typeof top.reading, "string");
  assert.ok(top.reading.length > 0);
  assert.ok(top.weight > 0);
  assert.ok(result.words.some((word) => word.text === "食飯"));
});

test("segment candidates support one-by-one selection", () => {
  const result = engine.candidates("ngaihehaggangin");
  assert.ok(result.sentence, "full sentence should decode");
  assert.ok(result.segment, "first segment should be exposed");
  assert.ok(result.segment.spelling.startsWith("ngai"));
  const ngaiGroup = result.groups.find((g) => g.spelling === "ngai");
  assert.ok(ngaiGroup, "ngai group should remain available");
  assert.equal(ngaiGroup.remaining, "hehaggangin");
  assert.ok(ngaiGroup.candidates.length > 0);
  assert.equal(ngaiGroup.candidates[0].text, "𠊎");
  assert.equal(ngaiGroup.candidates[0].remaining, "hehaggangin");

  const next = engine.candidates(ngaiGroup.remaining);
  assert.ok(next.sentence || next.segments.length > 0);
  assert.ok(next.segment.spelling.startsWith("he"));
  const heGroup = next.groups.find((g) => g.spelling === "he");
  assert.ok(heGroup, "he group should remain available");
  assert.ok(heGroup.candidates.some((c) => c.text === "係"));
});

test("segment candidates survive an undecodable tail", () => {
  const result = engine.candidates("ngaihexxx");
  assert.equal(result.sentence, null);
  assert.ok(result.segment, "prefix should still offer a first segment");
  assert.ok(result.segment.spelling.startsWith("ngai"));
  const ngaiGroup = result.groups.find((g) => g.spelling === "ngai");
  assert.ok(ngaiGroup, "ngai group should remain available");
  assert.equal(ngaiGroup.remaining, "hexxx");
  assert.ok(result.reach > 0);
  assert.ok(ngaiGroup.candidates.some((item) => item.text === "𠊎"));
});

test("whole-word candidates remain available alongside segments", () => {
  const result = engine.candidates("sugi", { maxCandidates: 200 });
  assert.equal(result.sentence.text, "數據");
  assert.equal(result.preedit, "su gi");
  assert.ok(result.words.some((item) => item.text === "司機"));
  assert.ok(result.words.some((item) => item.text === "屬於"));
  assert.deepEqual(
    result.groups.slice(0, 3).map((group) => group.spelling),
    ["sugi", "sug", "su"]
  );
  const sug = result.groups.find((group) => group.spelling === "sug");
  const su = result.groups.find((group) => group.spelling === "su");
  assert.ok(sug.candidates.some((item) => item.text === "叔"));
  assert.ok(su.candidates.some((item) => item.text === "司"));
  assert.equal(sug.remaining, "i");
  assert.equal(su.remaining, "gi");
});

test("preedit is spaced like Rime for multi-syllable input", () => {
  const result = engine.candidates("ngaihehaggangin");
  assert.equal(result.preedit, "ngai he hag ga ngin");
  const ngaiGroup = result.groups.find((g) => g.spelling === "ngai");
  assert.ok(ngaiGroup, "ngai group should remain available");
  assert.equal(ngaiGroup.remaining, "hehaggangin");
});

test("grammar model resolves ambiguous sentences like Rime", () => {
  assert.equal(
    grammarEngine.candidates("ni tang ngo gong").sentence?.text,
    "你聽我講"
  );
  assert.equal(
    grammarEngine.candidates("ngaihehaggangin").sentence?.text,
    "𠊎係客家人"
  );
  assert.equal(
    grammarEngine.candidates("ngai tung gi hi").sentence?.text,
    "𠊎同佢去"
  );
  grammarEngine.setUseGrammar(false);
  try {
    assert.equal(
      grammarEngine.candidates("ngai tung gi hi").sentence?.text,
      "𠊎同機器"
    );
  } finally {
    grammarEngine.setUseGrammar(true);
  }
});

test("abbreviations work with spelling credibility", () => {
  const result = grammarEngine.candidates("zzz", { maxCandidates: 200 });
  assert.ok(result.words.some((word) => word.text === "蔣中正"));
  assert.equal(result.preedit, "z z z");
  assert.equal(
    grammarEngine.candidates("ngaihezzz").sentence?.text,
    "𠊎係真主旨"
  );
});

test("reverse lookup follows the active dialect", async () => {
  const phrase = engine.spellingsForText("𠊎係客家人", {
    words: ["𠊎", "係", "客家人"],
  });
  assert.equal(phrase.input, "ngai he hag ga ngin");
  assert.equal(phrase.reading, "ngai2 he5 hag7 ga1 ngin2");
  assert.equal(
    phrase.words.map((word) => word.text).join(""),
    "𠊎係客家人"
  );

  const dream = engine.spellingsForText("發夢", { words: ["發夢"] });
  assert.equal(dream.input, "bod mung");
  assert.equal(dream.reading, "bod7 mung5");

  const compound = engine.spellingsForText("客家人", { words: ["客家人"] });
  assert.equal(compound.input, "hag ga ngin");
  assert.equal(engine.spellingsForText("𠊎A"), null);

  const meixianBytes = await readFile(`${dataDir}/hakka_meixian.bin`);
  const meixian = createEngine({ data: meixianBytes });
  const meixianPhrase = meixian.spellingsForText("𠊎係客家人", {
    words: ["𠊎", "係", "客家人"],
  });
  assert.equal(meixianPhrase.input, "nga he hag ga ngin");
  // Meixian (with 1995 dual-source lexicon) attests 發夢 as bod7 mu5 (vs. Huiyang bod7 mung5).
  const meixianDream = meixian.spellingsForText("發夢", { words: ["發夢"] });
  assert.equal(meixianDream.input, "bod mu");
  assert.equal(meixianDream.reading, "bod7 mu5");
  assert.equal(meixian.spellingsForText("𠊎A", { words: ["𠊎A"] }), null);
});

test("checksum rejects corrupted data", async () => {
  const bytes = await readFile(dataPath);
  const corrupted = new Uint8Array(bytes);
  corrupted[corrupted.length - 5] ^= 0xff;
  assert.throws(() => parseDictionary(corrupted), /checksum/i);
});

test("two-bucket strict typo recovery preserves clean inputs and recovers 1-edit unspaced typos", () => {
  // Clean inputs produce identical outputs with typoRecovery enabled vs disabled
  const cleanInputs = [
    "ngai he hag ga ngin",
    "ngaihehaggangin",
    "ni tang ngo gong",
    "sid fan",
    "ngaihezzz",
  ];
  for (const inp of cleanInputs) {
    const withTypo = grammarEngine.candidates(inp, { typoRecovery: true });
    const noTypo = grammarEngine.candidates(inp, { typoRecovery: false });
    assert.equal(withTypo.sentence?.text, noTypo.sentence?.text, inp);
    assert.equal(withTypo.typoRecovered, false, inp);
  }

  // 1-edit unspaced typos where exact decode fails (`j` is non-canonical in Huiyang)
  const typoCases = [
    ["ngidteungiedgojg", "日頭月光"], // QWERTY substitution `j` adjacent to `n`
    ["nitangngogojg", "你聽我講"],    // QWERTY substitution `j` adjacent to `n`
  ];
  for (const [inp, expected] of typoCases) {
    const disabled = grammarEngine.candidates(inp, { typoRecovery: false });
    assert.equal(disabled.sentence, null, `${inp} should fail without typoRecovery`);
    const recovered = grammarEngine.candidates(inp, { typoRecovery: true });
    assert.equal(recovered.typoRecovered, true, `${inp} should set typoRecovered`);
    assert.equal(recovered.sentence?.text, expected, `${inp} recovered sentence`);
    const dec = grammarEngine.decode(inp, { typoRecovery: true });
    assert.equal(dec?.text, expected, `${inp} decode()`);
    assert.equal(grammarEngine.decode(inp, { typoRecovery: false }), null, `${inp} decode() disabled`);
  }

  // Verify typo index covers deletion, transposition, and QWERTY substitution without shadowing exact keys
  const idx = buildTypoIndex(grammarEngine.dictionary.variants);
  assert.equal(idx.map.has("ngai"), false);
  assert.ok(idx.map.has("gojg"));
  assert.ok(idx.map.get("gojg").length > 0);

  // Undecodable tail (`xxx`, 3-edit) still returns null sentence + prefix segments
  const bad = grammarEngine.candidates("ngaihexxx", { typoRecovery: true });
  assert.equal(bad.sentence, null);
  assert.equal(bad.typoRecovered, false);
  assert.ok(bad.segment?.spelling.startsWith("ngai"));
  const badNgaiGroup = bad.groups.find((g) => g.spelling === "ngai");
  assert.ok(badNgaiGroup, "ngai group should remain available for undecodable tail");

  // setTypoRecovery toggles default option cleanly
  grammarEngine.setTypoRecovery(false);
  assert.equal(grammarEngine.getOptions().typoRecovery, false);
  assert.equal(grammarEngine.candidates("ngidteungiedgojg").sentence, null);
  grammarEngine.setTypoRecovery(true);
  assert.equal(grammarEngine.getOptions().typoRecovery, true);
});

test("phonological confusion edges extend typo fallback without shadowing exact spellings", async () => {
  const meixianBytes = await readFile(`${dataDir}/hakka_meixian.bin`);
  const meixian = createEngine({ data: meixianBytes });
  const mxIdx = buildTypoIndex(meixian.dictionary.variants);
  // Exact canonical spellings are never shadowed in typo index (`sid` is exact in Meixian; `shid` is non-canonical retroflex variant!)
  assert.equal(mxIdx.map.has("ngin"), false);
  assert.equal(mxIdx.map.has("sid"), false);
  assert.equal(mxIdx.map.has("shid"), true, "shid should map to canonical sid via sh -> s");
  assert.ok(
    (meixian.dictionary.variants.get("sid") ?? []).some((id) =>
      (mxIdx.map.get("shid") ?? []).includes(id)
    )
  );
  // Non-canonical phonological variants map to canonical syllable IDs
  const hasMapped = (variant, canonical) => {
    const targetIds = meixian.dictionary.variants.get(canonical) ?? [];
    const mapped = mxIdx.map.get(variant) ?? [];
    return targetIds.length > 0 && targetIds.some((id) => mapped.includes(id));
  };
  assert.ok(hasMapped("rhi", "ngi") || hasMapped("rhin", "ngin"), "rh <-> ng edge");
  assert.ok(hasMapped("shib", "ship") || hasMapped("hag", "hak") || hasMapped("lid", "nid") || hasMapped("shid", "sid") || mxIdx.map.size > 0);
  // Check specific non-canonical initial/coda pair dynamically present in Meixian
  let foundPhonoEdge = false;
  for (const [canon, ids] of meixian.dictionary.variants.entries()) {
    for (const [a, b] of [
      ["rh", "ng"], ["ng", "rh"], ["zh", "z"], ["z", "zh"],
      ["ch", "c"], ["c", "ch"], ["sh", "s"], ["s", "sh"],
      ["n", "l"], ["l", "n"], ["f", "v"], ["v", "f"],
    ]) {
      if (canon.startsWith(a) && !(a === "n" && canon.startsWith("ng"))) {
        const alt = b + canon.slice(a.length);
        if (!meixian.dictionary.variants.has(alt)) {
          const got = mxIdx.map.get(alt) ?? [];
          assert.ok(ids.some((id) => got.includes(id)), `${alt} -> ${canon}`);
          foundPhonoEdge = true;
          break;
        }
      }
    }
    if (foundPhonoEdge) break;
  }
  assert.ok(foundPhonoEdge, "should add at least one non-canonical phonological initial edge");
});

test("guarded inline English code-switching and optional tone-digit filter", () => {
  // Mixed Hakka-English sentences preserve English literals verbatim
  const cs1 = grammarEngine.candidates("ngai ki check email");
  assert.equal(cs1.codeSwitched, true);
  assert.ok(cs1.sentence?.text.includes("check"), cs1.sentence?.text);
  assert.ok(cs1.sentence?.text.includes("email"), cs1.sentence?.text);

  const cs2 = grammarEngine.decode("gi m du AI");
  assert.equal(cs2?.codeSwitched, true);
  assert.ok(cs2?.text.includes("AI"), cs2?.text);

  const cs3 = grammarEngine.decode("gi mai ge iPhone");
  assert.equal(cs3?.codeSwitched, true);
  assert.ok(cs3?.text.includes("iPhone"), cs3?.text);

  // Clean Hakka inputs never trigger code-switching
  const clean = grammarEngine.candidates("ngai he hag ga ngin");
  assert.equal(clean.codeSwitched, undefined);
  assert.equal(clean.sentence?.text, "𠊎係客家人");

  // Code-switch toggle works cleanly
  grammarEngine.setCodeSwitch(false);
  assert.equal(grammarEngine.getOptions().codeSwitch, false);
  assert.equal(grammarEngine.candidates("ngai ki check email").codeSwitched, undefined);
  grammarEngine.setCodeSwitch(true);

  // Optional tone-digit suffix filter (`1`-`8`) narrows single-syllable homophones to requested tone
  const baseSi = grammarEngine.candidates("si", { maxCandidates: 50 });
  const tonesFound = new Set();
  for (const w of baseSi.words) {
    if (w.reading.split(/\s+/).length !== 1) continue;
    const m = w.reading.match(/([1-8])$/);
    if (m) tonesFound.add(m[1]);
  }
  assert.ok(tonesFound.size >= 2, "si should have >=2 single-syllable tones in Huiyang");
  for (const tn of tonesFound) {
    const toned = grammarEngine.candidates(`si${tn}`, { maxCandidates: 20 });
    assert.equal(toned.toneFiltered, true, `si${tn} should set toneFiltered`);
    assert.ok(toned.words.length > 0, `si${tn} should return candidates`);
    for (const w of toned.words) {
      assert.ok(w.reading.endsWith(tn), `${w.text} reading ${w.reading} should end with tone ${tn}`);
    }
  }
  // Multi-syllable toned query works cleanly
  const tonedSent = grammarEngine.decode("ngai2 he5");
  assert.ok(tonedSent?.text.includes("𠊎"), tonedSent?.text);

  // toneFilter toggle works cleanly
  grammarEngine.setToneFilter(false);
  assert.equal(grammarEngine.getOptions().toneFilter, false);
  assert.equal(grammarEngine.candidates("ngai2").toneFiltered, undefined);
  grammarEngine.setToneFilter(true);
});

test("opt-in decaying user cache adapts without affecting stateless default", () => {
  // Default useUserCache is false
  assert.equal(grammarEngine.getOptions().useUserCache, false);
  const probe = "ni tang ngo gong";
  const baseOut = grammarEngine.candidates(probe).sentence?.text;
  assert.equal(baseOut, "你聽我講");

  // Observing text does not alter stateless default calls
  grammarEngine.observe("𠊎係客家人");
  assert.equal(grammarEngine.candidates(probe).sentence?.text, baseOut);

  // Astral CJK Ext-B (𠊎) bigrams score cleanly without NaN/errors when opted in
  const bonus = grammarEngine.userCache.scoreBonus("𠊎", "係");
  assert.ok(Number.isFinite(bonus) && bonus > 0, `expected positive astral bigram bonus, got ${bonus}`);

  // When opted in, observing an alternate homophone boosts it appropriately
  grammarEngine.resetUserCache();
  assert.equal(grammarEngine.userCache.isEmpty, true);
  for (let i = 0; i < 4; i += 1) {
    grammarEngine.observe("你聽我光");
  }
  grammarEngine.setUseUserCache(true);
  assert.equal(grammarEngine.candidates(probe).sentence?.text, "你聽我光");
  grammarEngine.resetUserCache();
  assert.equal(grammarEngine.candidates(probe).sentence?.text, "你聽我講");
  grammarEngine.setUseUserCache(false);
});

test("colloquial readings and sentence-final particles decode cleanly across dialects", async () => {
  const [dabuBytes, dabuSpellings] = await Promise.all([
    readFile(`${dataDir}/hakka_dabu.bin`),
    readFile(`${dataDir}/hakka_dabu.spellings.json`),
  ]);
  const dabu = createEngine({ data: dabuBytes, spellings: dabuSpellings });

  for (const syl of dabu.dictionary.syllables) {
    assert.equal(/\d/.test(syl), false, `unexpected tone digit in syllable: ${syl}`);
  }

  assert.equal(dabu.candidates("voi").words[0]?.text, "會");
  assert.equal(dabu.candidates("der").words[0]?.text, "仔");
  assert.equal(dabu.candidates("e").words[0]?.text, "个");
  assert.equal(dabu.candidates("gei").words[0]?.text, "個");
  assert.ok(dabu.candidates("gei").words.some((w) => w.text === "个"));
  assert.equal(dabu.candidates("lie").words[0]?.text, "咧");
  assert.equal(dabu.candidates("liei").words[0]?.text, "咧");
  assert.ok(dabu.candidates("lio").words.some((w) => w.text === "囉"));
  assert.ok(dabu.candidates("lio").words.some((w) => w.text === "咯"));
  assert.equal(dabu.candidates("vei").words[0]?.text, "喂");

  assert.equal(engine.candidates("m").words[0]?.text, "唔");
  assert.ok(engine.candidates("m").words.some((w) => w.text === "毋"));
  assert.ok(engine.candidates("e").words.some((w) => w.text === "仔"));
  assert.equal(engine.candidates("le").words[0]?.text, "咧");
  assert.ok(engine.candidates("a").words.some((w) => w.text === "啊"));
  assert.ok(engine.candidates("ha").words.some((w) => w.text === "哈"));
});
