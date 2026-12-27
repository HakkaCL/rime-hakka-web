# 客家話網頁輸入法｜Hakka Web IME

[![CI](https://github.com/HakkaCL/rime-hakka-web/actions/workflows/ci.yml/badge.svg)](https://github.com/HakkaCL/rime-hakka-web/actions/workflows/ci.yml)
[![Deploy Pages](https://github.com/HakkaCL/rime-hakka-web/actions/workflows/pages.yml/badge.svg)](https://github.com/HakkaCL/rime-hakka-web/actions/workflows/pages.yml)

A dependency-free browser IME engine and web demo for Hakka, driven by the
dictionaries and grammar models from
[`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka).

以純前端運行的客家話輸入法與網頁 demo，預設標準惠陽腔。字典、詞頻與語法模型
來自 `rime-hakka`，由 Python 導出器編譯成 `HKD1`；瀏覽器端以純 ESM 解碼，
不需要 WASM 或 librime。

**線上試打：** https://hakkacl.github.io/rime-hakka-web/

## 功能

- 支援 `rime-hakka` 全部十個方言點，預設標準惠陽腔；可切換現代詞增補。
- Rime 相容候選菜單：每頁 5 個候選、`PgUp`/`PgDn` 與 `-`/`=` 翻頁、
  音節空格 preedit、`Enter` 原樣上屏、`Backspace` 回退已選段。
- 跟隨光標的候選窗；候選附 H++ 帶調讀音，支援 `Space`/數字鍵/滑鼠選字。
- 手機軟鍵盤橋接：接上 system IME 的 composition，提交客拼後顯示候選；
  觸屏可點選、翻頁，候選窗會避開軟鍵盤與螢幕邊界。
- 「試一句」標音跟隨方言切換，由目前詞庫反查；該方言缺詞時示例自動隱藏。
- `.gram` 語法模型：解析 `Rime::Grammar/1.0`、Octagram 打分與 Rime 的
  top-7 `Poet` beam search，可切換「智慧整句」（同步 `rime-hakka` **v0.3.0** 資料包）。
- 雙桶嚴格拼寫糾錯（Two-Bucket Strict `7+7`）：僅在全句精確解碼失敗時觸發
  漏打、相鄰易位、QWERTY 鄰鍵置換與客家音系混淆邊（`rh↔ng`、`zh/ch/sh↔z/c/s`、
  `n↔l`、`f↔v`、`ed↔id`、`en↔in`、`eu↔iu`、`-b/-d/-g↔-p/-t/-k`）恢復，
  零乾淨輸入退化，保留未解碼前綴候選。
- 受保護的英文行內混輸與可選聲調數字過濾：僅在明確非客語英文詞／大寫縮寫出現時
  保留原文直出，並在音節末附帶 `1–8` 調號時篩選同調候選字（純小寫客拼完全旁路）。
- 會話級衰減用戶適應快取（`DecayingUserCache`，預設關閉供程式端確定性調用，網頁
  demo 啟用）：依已上屏漢字衰減記憶單元、二元與短語偏好，清除輸出時一併重置。
- 縮寫與拼寫 credibility：全拼優先；`zzz` 等縮寫輸入仍可正常組字。
- 純前端運行，不上傳輸入內容；支援淺色/深色。

## 專案結構

```text
rime-hakka-web/
  packages/engine/       # 純 ESM 引擎：HKD1、切分、Viterbi、語法 beam
  apps/web/              # 網頁 demo（Vite）
  docs/data-format.md    # HKD1 位元格式
  docs/architecture.md   # 引擎與資料流說明
  scripts/               # 資料建置與下載輔助
  tests/parity/          # 與導出器一致的 parity fixtures
```

資料導出器位於資料倉庫：

```text
rime-hakka/
  scripts/export_web_data.py
```

## 本機開發

需要 Node.js 20+、Python 3.10+ 與 PyYAML。兩個倉庫放在同一層：

```text
~/Projects/rime-hakka
~/Projects/rime-hakka-web
```

```bash
cd ~/Projects/rime-hakka-web
npm ci
npm run data:build          # 惠陽腔
npm test                    # 引擎單元與 parity 測試
npm run dev                 # 啟動網頁 demo
```

匯出全部十個方言（含 `.gram` 與拼寫 sidecar）：

```bash
npm run data:build:all
```

命令列檢視解碼結果：

```bash
node packages/engine/bin/decode.mjs \
  --data apps/web/public/data/hakka_huiyang.bin \
  --input "ngai he hag ga ngin" \
  --input "sid fan"
```

## 資料流

```text
rime-hakka（資料來源）
  *.dict.yaml + *_common.dict.yaml + *.schema.yaml + *.gram
        │ scripts/export_web_data.py
        ▼
  manifest.json + hakka_*.bin + *.spellings.json (+ *.gram)
        │ 靜態檔案
        ▼
rime-hakka-web/apps/web
        │
        ▼
packages/engine：解析 → 切分 → Viterbi / 候選
```

生成資料不提交到倉庫；本機與 CI 都以 `npm run data:build` 重新生成。

## 資料大小（惠陽腔）

| 項目 | 大小 |
|---|---:|
| `hakka_huiyang.bin` | 3.44 MB（brotli 約 1.35 MB） |
| `hakka_huiyang.spellings.json` | 22 KB |
| `.gram`（每個方言） | 2.67 MB（brotli 約 1.95 MB） |
| 應用程式 JS + CSS | 約 71 KB raw / 22 KB gzip |

## 測試與部署

- CI 會檢出 `rime-hakka`、生成資料、執行 `npm test` 並建置網頁。
- 推送到 `main` 後，`Deploy Pages` 會自動發佈到
  https://hakkacl.github.io/rime-hakka-web/。
- 其他部署方式（例如 Cloudflare Pages）見 [`docs/deploy.md`](docs/deploy.md)。

## 已知限制

- `Left`/`Right`/`Tab` 的組合游標編輯尚未實作。
- 網頁會話適應快取僅於記憶體內保存，重新整理頁面後清空；未持久化 Rime 使用者詞典。
- `max_homophones`/`max_homographs` 截斷未完全對齊；縮寫密集的整詞菜單
  可能與桌面 Rime 的頁數或排序略有差異。
- 16 條 hand-verified gold clauses 中，語法引擎目前命中 14 條；其餘差異
  主要來自使用者詞典/學習與桌面模型狀態。
- 移動端軟鍵盤已接上 system IME 的 composition 橋接：系統輸入法提交客拼
  （空白/Enter/候選）後，會轉入內建候選菜單；系統組字期間不會實時更新候選。
  實際行為仍建議在 Gboard 與 iOS 鍵盤上驗證。
- 示例標音會跟隨所選方言；方言詞庫缺詞時該示例會隱藏。罕用字（如 `𠊎`）
  依賴系統 CJK 字型。

## 授權與致謝

- 引擎與網頁：MIT。
- 字典資料：CC BY 4.0，來自
  [`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka)，詳見其
  [`NOTICE.md`](https://github.com/HakkaCL/rime-hakka/blob/main/NOTICE.md)。
- `.gram` 語法模型格式：BSD-3-Clause，來自
  [`lotem/librime-octagram`](https://github.com/lotem/librime-octagram)。
- 解碼與候選行為參考 [Rime Input Method Engine](https://rime.im)；
  Darts 雙數組查詢參考 [darts-clone](https://github.com/s-yata/darts-clone)。

歡迎 issue 與 PR。字典、讀音或詞頻問題請到
[`HakkaCL/rime-hakka`](https://github.com/HakkaCL/rime-hakka) 回報。
