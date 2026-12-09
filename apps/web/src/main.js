import { createEngine, normalizeInput } from "@hakka/ime-engine";
import "./style.css";

const PAGE_SIZE = 5;
const DATA_BASE = new URL("data/", document.baseURI);
const TONE_COUNT_LABELS = { 5: "五調", 6: "六調", 7: "七調", 8: "八調" };

const els = {
  dialect: document.querySelector("#dialect-select"),
  modeHakka: document.querySelector("#mode-hakka"),
  modeLatin: document.querySelector("#mode-latin"),
  commonToggle: document.querySelector("#common-toggle"),
  grammarToggle: document.querySelector("#grammar-toggle"),
  output: document.querySelector("#output"),
  workbench: document.querySelector("#workbench"),
  imeBar: document.querySelector("#ime-bar"),
  imeMode: document.querySelector("#ime-mode"),
  imeHint: document.querySelector("#ime-hint"),
  imeDialect: document.querySelector("#ime-dialect"),
  idleHint: document.querySelector("#idle-hint"),
  idleKeys: document.querySelector("#idle-keys"),
  popup: document.querySelector("#ime-popup"),
  popupReading: document.querySelector("#popup-reading"),
  popupCount: document.querySelector("#popup-count"),
  pagePrev: document.querySelector("#page-prev"),
  pageNext: document.querySelector("#page-next"),
  candidates: document.querySelector("#candidates"),
  copy: document.querySelector("#copy-btn"),
  clear: document.querySelector("#clear-btn"),
  status: document.querySelector("#load-status"),
  retry: document.querySelector("#retry-btn"),
  examples: document.querySelector("#example-list"),
  toneMeter: document.querySelector("#tone-meter"),
  toneLabel: document.querySelector("#tone-label"),
  toneList: document.querySelector("#tone-list"),
};

const state = {
  manifest: null,
  engine: null,
  dialect: null,
  composition: "",
  compositionEl: null,
  candidates: [],
  selected: 0,
  preedit: "",
  segmentNodes: [],
  remainderDirty: false,
  finished: false,
  includeCommon: true,
  grammarAvailable: false,
  grammarEnabled: true,
  mode: "hakka",
  lastResult: null,
  loading: true,
};

const EXAMPLES = [
  { han: "𠊎係客家人", input: "ngai he hag ga ngin" },
  { han: "日頭月光", input: "ngid teu ngied gong" },
  { han: "食飯", input: "sid fan" },
  { han: "發夢", input: "bod mung" },
  { han: "歐洲", input: "eu ziu" },
  { han: "客家話", input: "hag ga va" },
  { han: "分數", input: "fun su" },
];

const PUNCTUATION = new Map([
  [",", "，"],
  [".", "。"],
  ["?", "？"],
  ["!", "！"],
  [":", "："],
  [";", "；"],
  ["(", "（"],
  [")", "）"],
]);

function dataUrl(path) {
  return new URL(path, DATA_BASE).toString();
}

function initialInput() {
  const params = new URLSearchParams(window.location.search);
  return params.get("input") ?? params.get("q") ?? "";
}

async function fetchJson(path) {
  const response = await fetch(dataUrl(path));
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchBytes(path) {
  const response = await fetch(dataUrl(path));
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return response.arrayBuffer();
}

function setStatus(message, isError = false) {
  els.status.textContent = message;
  els.status.classList.toggle("is-error", isError);
  els.status.classList.toggle("is-visible", Boolean(message));
}

function toneCountLabel(count) {
  return TONE_COUNT_LABELS[count] ?? `${count} 調`;
}

function dialectLabel(dialect) {
  const name = dialect?.name ?? "";
  return name.replace(/^客家話[·・]\s*/, "") || dialect?.shortName || name;
}

function renderToneMeter(dialect) {
  const tones = dialect.tones ?? [];
  const values = dialect.toneValues ?? {};
  els.toneList.replaceChildren();
  if (!tones.length) {
    els.toneLabel.textContent = "調類";
    els.toneList.textContent = "—";
    els.toneMeter.title = "此方言未提供調類資料";
    return;
  }
  els.toneLabel.textContent = toneCountLabel(tones.length);
  const fragment = document.createDocumentFragment();
  tones.forEach((tone, index) => {
    if (index > 0) {
      fragment.append(document.createTextNode(" · "));
    }
    const digit = document.createElement("b");
    digit.textContent = tone;
    fragment.append(digit);
  });
  els.toneList.append(fragment);
  els.toneMeter.title = `H++ 調類與調值：${tones
    .map((tone) => `${tone} ${values[tone] ?? ""}`.trim())
    .join(" / ")}`;
}

function renderDialectMeta(dialect) {
  els.imeDialect.textContent = dialectLabel(dialect);
  els.dialect.title = [dialect.name, dialect.subgroup, dialect.description]
    .filter(Boolean)
    .join(" · ");
  els.grammarToggle.title = state.grammarAvailable
    ? "使用 .gram 語法模型排序整句"
    : dialect.grammar
      ? "語法模型載入失敗，使用詞頻模式"
      : "此方言未附語法模型";
}

function populateDialects(manifest) {
  els.dialect.replaceChildren();
  for (const dialect of manifest.dialects ?? []) {
    const option = document.createElement("option");
    option.value = dialect.id;
    option.textContent = dialect.name;
    if (dialect.subgroup) {
      option.title = dialect.subgroup;
    }
    els.dialect.append(option);
  }
  els.dialect.disabled = !(manifest.dialects ?? []).length;
}

/* ── 光標與組合字串 ───────────────────────────────────────── */

function updatePlaceholder() {
  els.output.classList.toggle("is-empty", !els.output.innerText.trim());
}

function placeCaretAfter(node) {
  const selection = window.getSelection();
  if (!selection) {
    return;
  }
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function placeCaretAtEnd(element) {
  const selection = window.getSelection();
  if (!selection) {
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function ensureOutputCaret() {
  const selection = window.getSelection();
  if (
    !selection ||
    !selection.rangeCount ||
    !els.output.contains(selection.anchorNode)
  ) {
    placeCaretAtEnd(els.output);
  }
}

function insertTextAtCaret(text) {
  els.output.focus({ preventScroll: true });
  ensureOutputCaret();
  const selection = window.getSelection();
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  const after = document.createRange();
  after.setStartAfter(node);
  after.collapse(true);
  selection.removeAllRanges();
  selection.addRange(after);
  updatePlaceholder();
}

function selectedCommitText() {
  const item = state.candidates[state.selected];
  if (!item) {
    return state.composition;
  }
  return item.kind === "raw" ? item.raw ?? state.composition : item.text;
}

function startComposition(text) {
  const normalized = normalizeInput(text);
  if (!normalized) {
    return;
  }
  if (state.compositionEl) {
    cancelComposition({ focus: false });
  }
  els.output.focus({ preventScroll: true });
  ensureOutputCaret();
  const selection = window.getSelection();
  const range = selection.getRangeAt(0);
  range.deleteContents();

  const span = document.createElement("span");
  span.className = "compose-inline";
  span.contentEditable = "false";
  span.textContent = normalized;
  range.insertNode(span);

  state.compositionEl = span;
  state.composition = normalized;
  state.preedit = normalized;
  state.selected = 0;
  state.segmentNodes = [];
  state.remainderDirty = false;
  state.finished = false;
  placeCaretAfter(span);
  updatePlaceholder();
  updateCandidates();
}

function updateComposition() {
  if (!state.compositionEl) {
    return;
  }
  updatePlaceholder();
  updateCandidates();
  if (state.compositionEl?.isConnected) {
    placeCaretAfter(state.compositionEl);
  }
}

function commitComposition(text) {
  const span = state.compositionEl;
  const value = text ?? selectedCommitText();
  if (!span || !span.isConnected) {
    state.compositionEl = null;
    state.composition = "";
    state.preedit = "";
    state.candidates = [];
    state.selected = 0;
    state.segmentNodes = [];
    state.remainderDirty = false;
    state.finished = false;
    state.lastResult = null;
    hidePopup();
    updateBar();
    updatePlaceholder();
    return;
  }

  const node = document.createTextNode(value);
  span.replaceWith(node);
  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  state.compositionEl = null;
  state.composition = "";
  state.preedit = "";
  state.candidates = [];
  state.selected = 0;
  state.segmentNodes = [];
  state.remainderDirty = false;
  state.finished = false;
  state.lastResult = null;
  hidePopup();
  updateBar();
  updatePlaceholder();
}

function commitSegment(item) {
  const span = state.compositionEl;
  if (!span || !span.isConnected || !item.remaining) {
    commitComposition(item.text);
    return;
  }
  const spelling = item.spelling ?? state.composition.slice(0, item.segmentEnd);
  const textNode = document.createTextNode(item.text);
  const nextSpan = document.createElement("span");
  nextSpan.className = "compose-inline";
  nextSpan.contentEditable = "false";
  span.replaceWith(textNode, nextSpan);
  state.segmentNodes.push({ node: textNode, spelling });

  state.compositionEl = nextSpan;
  state.composition = item.remaining;
  state.preedit = item.remaining;
  state.selected = 0;
  state.remainderDirty = false;
  state.finished = false;
  placeCaretAfter(nextSpan);
  updatePlaceholder();
  updateCandidates();
}

function commitCandidate(item) {
  if (!item) {
    return;
  }
  if (item.kind === "raw") {
    commitComposition(item.raw ?? state.composition);
    return;
  }
  if (item.remaining) {
    commitSegment(item);
    return;
  }
  commitComposition(item.text);
}

function commitSelectedCandidate() {
  const item = state.candidates[state.selected];
  if (item) {
    commitCandidate(item);
    return;
  }
  commitComposition(state.composition);
}

function cancelComposition({ focus = true } = {}) {
  const span = state.compositionEl;
  if (span?.isConnected) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStartBefore(span);
    range.collapse(true);
    span.remove();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
  state.compositionEl = null;
  state.composition = "";
  state.preedit = "";
  state.candidates = [];
  state.selected = 0;
  state.segmentNodes = [];
  state.remainderDirty = false;
  state.finished = false;
  state.lastResult = null;
  hidePopup();
  updateBar();
  updatePlaceholder();
  if (focus) {
    els.output.focus({ preventScroll: true });
  }
}

function commitIndex(index) {
  commitCandidate(state.candidates[index]);
}

/* ── 跟隨光標的候選窗 ─────────────────────────────────────── */

function hidePopup() {
  els.popup.hidden = true;
  els.popup.style.left = "";
  els.popup.style.top = "";
  els.candidates.replaceChildren();
  els.popupReading.textContent = "";
  els.popupCount.textContent = "";
  els.output.setAttribute("aria-expanded", "false");
  els.output.removeAttribute("aria-activedescendant");
}

function positionPopup() {
  if (els.popup.hidden || !state.compositionEl?.isConnected) {
    return;
  }
  requestAnimationFrame(() => {
    if (els.popup.hidden || !state.compositionEl?.isConnected) {
      return;
    }
    const caret = state.compositionEl.getBoundingClientRect();
    const bench = els.workbench.getBoundingClientRect();
    const box = els.popup.getBoundingClientRect();
    const gap = 8;
    const pad = 8;

    let left = caret.left - bench.left;
    left = Math.max(pad, Math.min(left, bench.width - box.width - pad));

    let top = caret.bottom - bench.top + gap;
    const viewportTop = window.visualViewport?.offsetTop ?? 0;
    const viewportBottom =
      viewportTop + (window.visualViewport?.height ?? window.innerHeight);
    const spaceBelow = viewportBottom - caret.bottom;
    const spaceAbove = caret.top - viewportTop;
    if (box.height + gap > spaceBelow && spaceAbove > spaceBelow) {
      top = caret.top - bench.top - box.height - gap;
      els.popup.dataset.placement = "above";
    } else {
      els.popup.dataset.placement = "below";
    }
    top = Math.max(pad, top);

    els.popup.style.left = `${Math.round(left)}px`;
    els.popup.style.top = `${Math.round(top)}px`;
  });
}

function renderCompositionDisplay() {
  const span = state.compositionEl;
  if (!span?.isConnected) {
    return;
  }
  const item = state.candidates[state.selected];
  span.replaceChildren();
  if (item && item.segmentEnd > 0) {
    const raw = state.composition;
    const lead = document.createElement("span");
    lead.className = "compose-lead";
    lead.textContent = raw.slice(0, item.segmentEnd);
    const rest = document.createElement("span");
    rest.textContent = raw.slice(item.segmentEnd);
    span.append(lead, rest);
  } else {
    span.textContent = state.preedit || state.composition;
  }
}

function renderCandidates() {
  els.candidates.replaceChildren();
  if (state.mode === "latin" || !state.composition) {
    return;
  }

  if (state.candidates.length === 0) {
    const empty = document.createElement("p");
    empty.className = "candidate-empty";
    empty.textContent = "沒有候選；按 Space 輸入原始字母。";
    els.candidates.append(empty);
    els.popupReading.textContent = state.preedit || state.composition;
    els.popupCount.textContent = "無候選";
    els.pagePrev.disabled = true;
    els.pageNext.disabled = true;
    els.output.setAttribute("aria-expanded", "false");
    els.output.removeAttribute("aria-activedescendant");
    renderCompositionDisplay();
    els.popup.hidden = false;
    positionPopup();
    return;
  }

  const pageCount = Math.max(
    1,
    Math.ceil(state.candidates.length / PAGE_SIZE)
  );
  let page = Math.floor(state.selected / PAGE_SIZE);
  if (page >= pageCount) {
    page = pageCount - 1;
    state.selected = page * PAGE_SIZE;
  }
  if (state.selected < 0) {
    state.selected = 0;
  }

  const start = page * PAGE_SIZE;
  const pageItems = state.candidates.slice(start, start + PAGE_SIZE);
  const selectedItem = state.candidates[state.selected] ?? pageItems[0];
  els.popupReading.textContent =
    selectedItem?.reading || state.preedit || state.composition;
  els.popupCount.textContent =
    pageCount > 1
      ? `${page + 1}/${pageCount}`
      : `${state.candidates.length} 候選`;
  els.pagePrev.disabled = page <= 0;
  els.pageNext.disabled = page >= pageCount - 1;

  const fragment = document.createDocumentFragment();
  pageItems.forEach((item, offset) => {
    const index = start + offset;
    const button = document.createElement("button");
    button.type = "button";
    button.id = `candidate-${index}`;
    button.className = "candidate";
    button.tabIndex = -1;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", index === state.selected ? "true" : "false");
    if (index === state.selected) {
      button.classList.add("is-selected");
    }
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    button.addEventListener("click", () => commitIndex(index));

    const number = document.createElement("span");
    number.className = "candidate-number";
    number.textContent = String(offset + 1);

    const body = document.createElement("span");
    body.className = "candidate-body";

    const text = document.createElement("span");
    text.className = "candidate-text";
    text.textContent = item.text;

    const readingEl = document.createElement("span");
    readingEl.className = "candidate-reading";
    readingEl.textContent = item.reading || "";

    body.append(text, readingEl);
    button.append(number, body);

    if (item.badge) {
      const badge = document.createElement("span");
      badge.className = `candidate-kind kind-${item.kind}`;
      badge.textContent = item.badge;
      button.append(badge);
    }

    fragment.append(button);
  });

  els.candidates.append(fragment);
  els.output.setAttribute("aria-expanded", "true");
  els.output.setAttribute(
    "aria-activedescendant",
    `candidate-${state.selected}`
  );
  renderCompositionDisplay();
  els.popup.hidden = false;
  positionPopup();
}

/* ── 狀態列與候選資料 ─────────────────────────────────────── */

function updateBar() {
  const isLatin = state.mode === "latin";
  const composing = Boolean(state.compositionEl && state.composition);
  els.imeMode.textContent = isLatin ? "西文" : "客拼";
  els.imeHint.textContent = isLatin
    ? "直接輸入"
    : composing
      ? "1–5 選字 · Space 確認 · PgUp/PgDn 翻頁"
      : "";

  if (isLatin) {
    els.imeBar.dataset.state = "latin";
    els.idleHint.textContent = "西文模式：按鍵直接輸入，不會轉換成客拼。";
    els.idleKeys.hidden = true;
    return;
  }

  if (state.loading) {
    els.imeBar.dataset.state = "idle";
    els.idleHint.textContent = "正在載入詞庫…";
    els.idleKeys.hidden = true;
    return;
  }

  if (!state.engine) {
    els.imeBar.dataset.state = "idle";
    els.idleHint.textContent = "資料尚未載入。";
    els.idleKeys.hidden = true;
    return;
  }

  if (composing) {
    els.imeBar.dataset.state = "composing";
    els.idleKeys.hidden = true;
    return;
  }

  els.imeBar.dataset.state = "idle";
  els.idleKeys.hidden = false;
  els.idleHint.innerHTML =
    "直接點紙面輸入客拼，例如 <code>ngai he hag ga ngin</code>";
}

function renderAll() {
  updateBar();
  updatePlaceholder();
  if (state.compositionEl && state.composition) {
    renderCandidates();
  } else {
    hidePopup();
  }
}

function precedingTextForComposition() {
  const span = state.compositionEl;
  if (!span?.isConnected) {
    return "";
  }
  const range = document.createRange();
  range.setStart(els.output, 0);
  range.setEndBefore(span);
  const text = range.toString().replace(/\s+/g, "");
  return Array.from(text).slice(-3).join("");
}

function updateCandidates() {
  if (state.mode === "latin" || !state.engine || !state.composition) {
    state.candidates = [];
    state.selected = 0;
    state.preedit = "";
    state.lastResult = null;
    renderAll();
    return;
  }

  const result = state.engine.candidates(state.composition, {
    includeCommon: state.includeCommon,
    maxCandidates: 200,
    precedingText: precedingTextForComposition(),
  });
  state.lastResult = result;
  state.preedit = result.preedit || state.composition;

  const items = [];
  const seen = new Set();
  const add = (item) => {
    if (!item || seen.has(item.text)) {
      return;
    }
    seen.add(item.text);
    items.push({ ...item, raw: state.composition });
  };

  const sentenceSteps = result.sentence?.path?.length ?? 0;
  if (result.sentence) {
    add({
      kind: "sentence",
      text: result.sentence.text,
      reading: state.engine.formatSentence(result.sentence.path),
      score: result.sentence.score,
      remaining: "",
      segmentEnd: 0,
    });
  }

  for (const word of result.words ?? []) {
    add({
      kind: word.isCommon ? "common" : "word",
      text: word.text,
      reading: word.reading,
      weight: word.weight,
      remaining: "",
      segmentEnd: 0,
    });
  }

  for (const group of result.groups ?? []) {
    for (const segment of group.candidates ?? []) {
      add({
        kind: segment.isCommon ? "common" : "word",
        text: segment.text,
        reading: segment.reading,
        weight: segment.weight,
        spelling: group.spelling,
        remaining: group.remaining,
        segmentEnd: group.end,
      });
    }
  }

  if (items.length === 0) {
    add({
      kind: "raw",
      text: state.composition,
      reading: "原始輸入",
      remaining: "",
      segmentEnd: 0,
    });
  }

  state.candidates = items;
  state.selected = 0;
  renderAll();
}

function moveSelection(delta) {
  if (state.candidates.length === 0) {
    return;
  }
  state.selected = Math.max(
    0,
    Math.min(state.candidates.length - 1, state.selected + delta)
  );
  renderCandidates();
}

function pageBy(delta) {
  if (state.candidates.length === 0) {
    return;
  }
  const pageCount = Math.max(
    1,
    Math.ceil(state.candidates.length / PAGE_SIZE)
  );
  const page = Math.floor(state.selected / PAGE_SIZE);
  const next = Math.max(0, Math.min(pageCount - 1, page + delta));
  state.selected = next * PAGE_SIZE;
  renderCandidates();
}

/* ── 引擎與方言 ───────────────────────────────────────────── */

async function loadDialect(dialectId) {
  if (!state.manifest) {
    return;
  }
  const dialect = (state.manifest.dialects ?? []).find(
    (item) => item.id === dialectId
  );
  if (!dialect) {
    setStatus(`找不到方言點：${dialectId}`, true);
    return;
  }

  const previousId = state.dialect?.id;
  state.loading = true;
  cancelComposition({ focus: false });
  els.dialect.disabled = true;
  els.dialect.value = dialect.id;
  els.retry.hidden = true;
  setStatus(`載入 ${dialect.shortName ?? dialect.name}…`);
  renderAll();

  try {
    const bytes = await fetchBytes(dialect.file);
    let spellings = null;
    if (dialect.spellings?.file) {
      try {
        spellings = await fetchBytes(dialect.spellings.file);
      } catch (error) {
        console.warn("spelling metadata load failed", error);
      }
    }
    let grammarBytes = null;
    if (dialect.grammar?.file) {
      setStatus("載入語法模型…");
      try {
        grammarBytes = await fetchBytes(dialect.grammar.file);
      } catch (error) {
        console.warn("grammar load failed", error);
      }
    }
    state.engine = createEngine({
      data: bytes,
      spellings,
      grammar: grammarBytes,
      grammarConfig: dialect.grammar?.config,
      includeCommon: state.includeCommon,
      useGrammar: state.grammarEnabled,
    });
    state.grammarAvailable = Boolean(grammarBytes);
    state.dialect = dialect;
    state.composition = "";
    state.candidates = [];
    state.selected = 0;
    state.lastResult = null;
    els.commonToggle.disabled = !(dialect.counts?.commonEntries > 0);
    els.grammarToggle.disabled = !state.grammarAvailable;
    els.grammarToggle.checked = state.grammarAvailable && state.grammarEnabled;
    renderToneMeter(dialect);
    renderDialectMeta(dialect);
    setStatus("");
  } catch (error) {
    console.error(error);
    if (previousId) {
      els.dialect.value = previousId;
    } else {
      els.imeDialect.textContent = "—";
      els.toneLabel.textContent = "調類";
      els.toneList.textContent = "—";
      els.grammarToggle.disabled = true;
      els.grammarToggle.checked = false;
      els.grammarToggle.title = "詞庫載入失敗，無法使用語法模型";
    }
    setStatus("資料載入失敗，請檢查網路後重試。", true);
    els.retry.hidden = false;
  } finally {
    state.loading = false;
    els.dialect.disabled = false;
    renderAll();
  }
}

function setMode(mode) {
  state.mode = mode === "latin" ? "latin" : "hakka";
  const isHakka = state.mode === "hakka";
  els.modeHakka.classList.toggle("is-active", isHakka);
  els.modeLatin.classList.toggle("is-active", !isHakka);
  els.modeHakka.setAttribute("aria-pressed", String(isHakka));
  els.modeLatin.setAttribute("aria-pressed", String(!isHakka));
  if (!isHakka) {
    cancelComposition({ focus: false });
  }
  updateBar();
  els.output.focus({ preventScroll: true });
}

/* ── 鍵盤與貼上 ───────────────────────────────────────────── */

function pageCount() {
  return Math.max(1, Math.ceil(state.candidates.length / PAGE_SIZE));
}

function currentPage() {
  return Math.floor(state.selected / PAGE_SIZE);
}

function commitRawComposition() {
  if (!state.compositionEl) {
    return;
  }
  commitComposition(state.composition);
}

function escapeComposition() {
  if (state.segmentNodes.length > 0) {
    const span = state.compositionEl;
    if (span?.isConnected) {
      span.remove();
    }
    state.compositionEl = null;
    state.composition = "";
    state.preedit = "";
    state.candidates = [];
    state.selected = 0;
    state.segmentNodes = [];
    state.remainderDirty = false;
    state.finished = true;
    state.lastResult = null;
    hidePopup();
    updateBar();
    updatePlaceholder();
    els.output.focus({ preventScroll: true });
    return;
  }
  cancelComposition();
}

function backspaceComposition() {
  if (state.segmentNodes.length > 0 && !state.remainderDirty) {
    const last = state.segmentNodes.pop();
    if (last.node.isConnected) {
      last.node.remove();
    }
    state.composition = `${last.spelling}${state.composition}`;
    state.preedit = state.composition;
    state.remainderDirty = true;
    state.finished = false;
    state.selected = 0;
    updatePlaceholder();
    updateCandidates();
    state.selected = Math.min(1, state.candidates.length - 1);
    renderCandidates();
    return;
  }

  state.composition = state.composition.slice(0, -1);
  state.remainderDirty = true;
  state.selected = 0;
  if (!state.composition) {
    if (state.segmentNodes.length === 0) {
      cancelComposition();
    } else {
      const span = state.compositionEl;
      if (span?.isConnected) {
        span.remove();
      }
      state.compositionEl = null;
      state.preedit = "";
      state.candidates = [];
      state.segmentNodes = [];
      state.lastResult = null;
      state.finished = true;
      hidePopup();
      updateBar();
      updatePlaceholder();
    }
    return;
  }
  updateComposition();
}

function onKeyDown(event) {
  if (event.target !== els.output || event.isComposing) {
    return;
  }
  if (
    (event.metaKey || event.ctrlKey) &&
    ["b", "i", "u"].includes(event.key.toLowerCase())
  ) {
    event.preventDefault();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (state.mode === "latin" || state.loading) {
    return;
  }

  const key = event.key;
  const hasComposition = Boolean(state.compositionEl && state.composition);

  if (state.finished) {
    if (key === " " || key === "Enter") {
      event.preventDefault();
      state.finished = false;
      return;
    }
    state.finished = false;
  }

  if (hasComposition) {
    if (key === "Backspace") {
      event.preventDefault();
      backspaceComposition();
      return;
    }

    if (key === "Escape") {
      event.preventDefault();
      escapeComposition();
      return;
    }

    if (key === " ") {
      event.preventDefault();
      commitSelectedCandidate();
      return;
    }

    if (key === "Enter") {
      event.preventDefault();
      commitRawComposition();
      return;
    }

    if (/^[1-9]$/.test(key)) {
      event.preventDefault();
      const position = Number(key) - 1;
      if (position < PAGE_SIZE) {
        const index = currentPage() * PAGE_SIZE + position;
        if (index < state.candidates.length) {
          commitIndex(index);
        }
      }
      return;
    }

    if (key === "ArrowDown") {
      event.preventDefault();
      moveSelection(1);
      return;
    }

    if (key === "ArrowUp") {
      event.preventDefault();
      moveSelection(-1);
      return;
    }

    if (key === "PageDown" || key === "=") {
      event.preventDefault();
      pageBy(1);
      return;
    }

    if (key === "PageUp" || key === "-") {
      event.preventDefault();
      pageBy(-1);
      return;
    }

    if ((key === "." || key === ",") && pageCount() > 1) {
      event.preventDefault();
      pageBy(key === "." ? 1 : -1);
      return;
    }

    if (key === "ArrowLeft" || key === "ArrowRight") {
      // Rime moves the composition cursor here.  Keep the caret after the
      // composition until that editing model is implemented.
      event.preventDefault();
      return;
    }

    if (/^[a-zA-Z]$/.test(key)) {
      event.preventDefault();
      state.composition += key.toLowerCase();
      state.remainderDirty = true;
      state.finished = false;
      state.selected = 0;
      updateComposition();
      return;
    }

    if (PUNCTUATION.has(key)) {
      event.preventDefault();
      commitComposition(selectedCommitText());
      insertTextAtCaret(PUNCTUATION.get(key));
      return;
    }

    if (key === "Delete" || key.length === 1) {
      event.preventDefault();
    }
    return;
  }

  if (/^[a-zA-Z]$/.test(key)) {
    event.preventDefault();
    startComposition(key.toLowerCase());
    return;
  }

  if (key === "Enter") {
    event.preventDefault();
    insertTextAtCaret("\n");
    return;
  }

  if (PUNCTUATION.has(key)) {
    event.preventDefault();
    insertTextAtCaret(PUNCTUATION.get(key));
  }
}

function onPaste(event) {
  event.preventDefault();
  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (!text) {
    return;
  }
  if (state.compositionEl) {
    commitComposition(selectedCommitText());
  }
  insertTextAtCaret(text);
}

function onSelectionChange() {
  if (!state.compositionEl) {
    return;
  }
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount) {
    return;
  }
  const range = selection.getRangeAt(0);
  if (!els.output.contains(range.startContainer)) {
    return;
  }
  const expected = document.createRange();
  expected.setStartAfter(state.compositionEl);
  expected.collapse(true);
  if (
    !range.collapsed ||
    range.compareBoundaryPoints(Range.START_TO_START, expected) !== 0
  ) {
    commitComposition(selectedCommitText());
  }
}

/* ── 頁面行為 ─────────────────────────────────────────────── */

function revealWorkbench() {
  const top = window.scrollY + els.workbench.getBoundingClientRect().top - 16;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
}

function renderExamples() {
  els.examples.replaceChildren();
  for (const example of EXAMPLES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "example";
    button.addEventListener("click", () => {
      if (state.mode !== "hakka") {
        setMode("hakka");
      }
      els.output.focus({ preventScroll: true });
      placeCaretAtEnd(els.output);
      startComposition(example.input);
      revealWorkbench();
    });

    const han = document.createElement("span");
    han.className = "example-han";
    han.textContent = example.han;

    const input = document.createElement("span");
    input.className = "example-input";
    input.textContent = example.input;

    button.append(han, input);
    els.examples.append(button);
  }
}

async function copyOutput() {
  const text = els.output.innerText;
  if (!text.trim()) {
    setStatus("還沒有可複製的內容", true);
    window.setTimeout(() => setStatus(""), 1600);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(els.output);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const copied = document.execCommand("copy");
    if (!copied) {
      setStatus("複製失敗，請手動選取", true);
      return;
    }
  }
  els.copy.textContent = "已複製";
  setStatus("已複製到剪貼簿");
  window.setTimeout(() => {
    els.copy.textContent = "複製";
    setStatus("");
  }, 1600);
  els.output.focus({ preventScroll: true });
}

function retryLoad() {
  if (!state.manifest) {
    window.location.reload();
    return;
  }
  loadDialect(els.dialect.value || state.manifest.defaultDialect);
}

function wireEvents() {
  els.output.addEventListener("keydown", onKeyDown);
  els.output.addEventListener("paste", onPaste);
  els.output.addEventListener("input", updatePlaceholder);
  els.output.addEventListener("pointerdown", () => {
    if (state.compositionEl) {
      commitComposition(selectedCommitText());
    }
  });
  els.output.addEventListener("blur", () => {
    if (state.compositionEl) {
      commitComposition(selectedCommitText());
    }
  });
  document.addEventListener("selectionchange", onSelectionChange);
  window.addEventListener(
    "scroll",
    () => {
      if (state.compositionEl) {
        positionPopup();
      }
    },
    { passive: true }
  );
  window.addEventListener("resize", () => {
    if (state.compositionEl) {
      positionPopup();
    }
  });
  window.visualViewport?.addEventListener("resize", () => {
    if (state.compositionEl) {
      positionPopup();
    }
  });
  window.visualViewport?.addEventListener("scroll", () => {
    if (state.compositionEl) {
      positionPopup();
    }
  });

  els.popup.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  els.pagePrev.addEventListener("click", () => pageBy(-1));
  els.pageNext.addEventListener("click", () => pageBy(1));

  els.modeHakka.addEventListener("click", () => {
    setMode("hakka");
  });

  els.modeLatin.addEventListener("click", () => {
    setMode("latin");
  });

  els.grammarToggle.addEventListener("change", () => {
    state.grammarEnabled = els.grammarToggle.checked;
    state.engine?.setUseGrammar(state.grammarEnabled);
    if (state.composition) {
      updateCandidates();
    } else {
      renderAll();
    }
    els.grammarToggle.title = state.grammarAvailable
      ? "使用 .gram 語法模型排序整句"
      : "此方言未附語法模型";
    els.output.focus({ preventScroll: true });
  });

  els.commonToggle.addEventListener("change", () => {
    state.includeCommon = els.commonToggle.checked;
    state.engine?.setIncludeCommon(state.includeCommon);
    if (state.composition) {
      updateCandidates();
    } else {
      renderAll();
    }
    els.output.focus({ preventScroll: true });
  });

  els.dialect.addEventListener("change", async () => {
    await loadDialect(els.dialect.value);
    els.output.focus({ preventScroll: true });
  });

  els.clear.addEventListener("click", () => {
    els.output.replaceChildren();
    cancelComposition({ focus: false });
    updatePlaceholder();
    els.output.focus({ preventScroll: true });
    placeCaretAtEnd(els.output);
  });

  els.copy.addEventListener("click", copyOutput);
  els.retry.addEventListener("click", retryLoad);
}

async function boot() {
  renderExamples();
  wireEvents();
  state.loading = true;
  setStatus("載入資料…");
  updatePlaceholder();
  updateBar();

  try {
    const manifest = await fetchJson("manifest.json");
    state.manifest = manifest;
    populateDialects(manifest);
    const defaultId = manifest.defaultDialect ?? manifest.dialects?.[0]?.id;
    await loadDialect(defaultId);
    const prefill = initialInput();
    if (prefill) {
      els.output.focus({ preventScroll: true });
      placeCaretAtEnd(els.output);
      startComposition(prefill);
    } else if (window.matchMedia?.("(pointer: fine)").matches) {
      els.output.focus({ preventScroll: true });
    }
  } catch (error) {
    console.error(error);
    setStatus("資料載入失敗，請檢查網路後重試。", true);
    els.retry.hidden = false;
    els.idleHint.textContent = "資料尚未載入。";
  } finally {
    state.loading = false;
    renderAll();
  }
}

boot();
