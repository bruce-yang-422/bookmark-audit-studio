<p align="center">
  <img src="./browser-extension/icons/logo.svg" alt="書籤檢測分類工作室（Bookmark Audit Studio）Logo" width="76" height="76" />
</p>

<h1 align="center">書籤檢測分類工作室（Bookmark Audit Studio）</h1>

<p align="center">
  <strong>繁體中文</strong> | <a href="./README.en.md">English</a> | <a href="https://bookmark-audit.stack-base.com/">官方網站</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-1.1.0-4F46E5?style=flat-square" alt="Version 1.1.0" />
  <img src="https://img.shields.io/badge/Manifest-V3-2563EB?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-0EA5E9?style=flat-square" alt="Chrome | Edge" />
  <img src="https://img.shields.io/badge/Storage-IndexedDB%20%7C%20100%25%20Local-10B981?style=flat-square" alt="IndexedDB 100% Local" />
  <img src="https://img.shields.io/badge/AI%20Optional-Gemini%20%7C%20OpenAI%20%7C%20Claude-7C3AED?style=flat-square" alt="AI Optional" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-16A34A?style=flat-square" alt="MIT License" /></a>
</p>

**書籤檢測分類工作室（Bookmark Audit Studio）** 是 Chrome／Edge 的 Manifest V3 擴充功能。工作台可批次檢測連結、擷取摘要、整理標籤與瀏覽器資料夾，並匯出 CSV、JSON、Markdown 或瀏覽器書籤 HTML。工作台資料儲存在本機 IndexedDB。選用 AI 整理時，由你設定的供應商分析選取的書籤資料。

---

## 專案在做什麼

本擴充套件以 **全螢幕管理後台（`dashboard.html`）＋ 本地 IndexedDB 資料庫 ＋ Background Service Worker** 三層架構運作：

- **工具列快速收藏**：在當前分頁選擇瀏覽器資料夾、依內容補標籤、加備註，並可在儲存後檢測網址。緊湊視窗與工作台共用語言和主題。
- **全螢幕獨立後台（Dashboard / Workspace）**：
  - 從工具列的快速收藏視窗選「開啟工作台」，或從擴充功能選項頁進入全螢幕工作台。
  - **頂部 KPI 儀表板與全域進度橫幅**：即時呈現總書籤數、有效網址數與存活率、失效／異常數、已分類／未分類比例，以及即時批次／重測進度條。
  - **側欄導覽與快速分類樹**：提供首頁、全部書籤、檢測任務中心、標籤管理、分類資料夾、待檢查、待整理和系統設定。
  - **主資料表格（Data Grid）**：支援多欄位排序、即時關鍵字搜尋、依狀態／分類／資料夾篩選、側滑詳細編輯抽屜（可同步更新瀏覽器書籤標題與網址），以及批次重新檢測、批次修改分類、批次移至瀏覽器資料夾、批次匯出與批次刪除。
  - **檢測例外**：單筆或批次加入內網、本機等書籤，並在「全部書籤」按狀態篩選或取消例外。
- **三軌書籤來源、資料夾雙向控制與跨電腦編輯**：
  - **一鍵讀取與即時控制瀏覽器書籤**：透過 `chrome.bookmarks` API 讀取書籤樹，支援直接在後台新增／改名／移動／刪除瀏覽器資料夾、新增書籤，以及一鍵依分類或原路徑寫回／重組瀏覽器書籤。
  - **外部 HTML 匯入**：支援拖曳或上傳 `bookmarks*.html`（支援覆蓋或附加模式），完整保留巢狀 `<DL>`／`<H3>` 資料夾路徑。
  - **CSV／JSON 報表匯回**可合併、附加或取代工作台資料。以合併模式匯回時，請保留 `record_uid` 和原始網址，讓工作台核對正確的書籤。
- **細粒度 8 類狀態分流**：

| 狀態中文名詞 | 狀態代碼 (`check_result`) | 判定特徵 | 有效性 (`is_valid`) | 後台處理方式 |
| :--- | :--- | :--- | :---: | :--- |
| **正常有效** | `VALID` | HTTP 2xx（含登入驗證頁與同網域多語系網站） | `true` | 保留於有效庫，擷取前 300 字摘要並自動歸類 |
| **頁面不存在** | `DEAD_404` | HTTP `404` / `410` | `false` | 歸入「失效清理區」，自動查詢 Wayback Machine 快照 |
| **無法連線** | `DEAD_UNREACHABLE` | DNS 解析失敗、連線被拒等網路錯誤 | `false` | 歸入「失效清理區」，自動查詢 Wayback Machine 快照 |
| **連線逾時** | `TIMEOUT` | 超過設定逾時時間（預設 8 秒） | `false` | 支援低優先級自動重試與一鍵「針對逾時項目重試」 |
| **安全憑證異常** | `SSL_ERROR` | HTTPS 憑證過期或無效 | `false` | 標記憑證異常警告供人工檢視 |
| **網域停泊／待售** | `SOFT_404_PARKED` | 網域出售／停泊頁（含 HugeDomains、Sedo、`ww38.*`）或假性 404 | `false` | 透過中英文關鍵字與網域規則過濾誤判 |
| **網站已易主／轉址** | `DOMAIN_CHANGED` | 跨網域跳轉無關站點（如無名小站轉址）或博弈劫持頁 | `false` | 提醒確認網域是否已易主或關站 |
| **防護阻擋（待確認）** | `BLOCKED_WAF` | HTTP `403` / `429` / `499` / `503` 或中英文 Cloudflare 驗證頁 | `unknown` | 轉入背景分頁補抓模式（Tab Render）讀取真實畫面 |

- **前 300 字加權精華摘要**：解析前自動剝離 `<script>`、`<style>` 與行內事件屬性（完全符合 MV3 CSP），依權重結合 `<title>`、`<meta description>`／`og:description` 與正文，並自動處理 UTF-8／Big5／GBK 編碼。
- **本機規則與選用 AI 整理**支援自訂分類規則，也可依網站內容補標籤。設定 Gemini、OpenAI 或 Claude 後，可對選取的書籤預覽 AI 標籤與資料夾建議。
- **個人化設定與規則 JSON 備份／還原**：一鍵匯出與還原所有檢測參數、介面偏好（排序、分頁、匯出分層）與分類規則庫（預設不匯出 API Key 以策安全，亦可手動勾選包含）。

## 為什麼這個專案有用

- **零外部伺服器依賴**：完全在本地瀏覽器透過 **IndexedDB** 與 `chrome.storage.local` 持久化數千至數萬筆書籤明細與斷點進度（具 `inFlightIds` 重啟復原保險，確保 100% 不漏筆）。
- **開闊的全螢幕工作台體驗**：相較受限於小尺寸的 Popup 視窗，全螢幕表格能流暢進行網址存活稽核、多維搜尋排序、知識庫分類整理、資料夾重組與失效清理。
- **低頻寬且高準確率**：每個頁面僅串流讀取前 50KB HTML，結合 Soft-404 過濾、中文 Cloudflare WAF 辨識、背景分頁補抓與 Wayback Machine 快照補救，大幅降低誤判。

<p align="center">
  <img src="./assets/banner.svg" alt="書籤檢測分類工作室（Bookmark Audit Studio）功能總覽 Banner" width="100%" />
</p>

## 快速開始

### 1. 在 Chrome / Edge 載入擴充功能

一般使用請下載並解壓縮 [GitHub Releases 的安裝 ZIP](https://github.com/bruce-yang-422/bookmark-audit-studio/releases/latest)。

Git 倉庫已追蹤建置好的 `browser-extension/dist/`，可直接載入。修改原始碼後，在 `browser-extension/` 執行 `npm ci` 和 `npm run build` 重新建置。

1. 開啟瀏覽器前往 `chrome://extensions/`（Edge 為 `edge://extensions/`）。
2. 開啟右上角 **「開發人員模式」**。
3. 點擊 **「載入未封裝項目」**，選擇含有 `manifest.json` 的解壓資料夾，或原始碼建置後的 `browser-extension/dist`。
4. 點擊擴充功能圖示，開啟當前分頁的快速收藏視窗。可選擇瀏覽器資料夾、編輯標籤與備註，或重測已收藏的連結。點「開啟工作台」可進入完整介面，若已有對應記錄會開啟詳情。點語言選單旁的主題圖示可依序切換淺色、深色與跟隨系統。
5. 要在工作台搜尋或檢測，點「讀取瀏覽器書籤」或「匯入 HTML」。到「全部書籤」點「詳細資料」可查看 HTTP 狀態、轉址與摘要。「分類資料夾」以卡片樹呈現實際資料夾層級，移動可以累積後一次儲存。標籤可手動編輯，或在「標籤管理」依網站內容補上。

交給 AI 重排資料夾時，優先下載首頁匯出的 HTML，並請 AI 保留 `DATA-BOOKMARK-ID`、標題與網址。Chrome／Edge 原生 HTML 也可使用。瀏覽器匯入可能與舊書籤並存，替換前請先備份。完成後從「檢測任務中心 → 同步目前瀏覽器書籤」更新工作台。若要讓 AI 參考已有的標籤和摘要，從首頁右欄「使用工作台匯入與寫回」先匯出 CSV／JSON。編輯時保留 `record_uid` 和原始網址，匯回後到「分類資料夾 → 將後台結果寫回／重組瀏覽器書籤」預覽並套用。保留路徑時，根層捷徑會直接寫入所選位置，資料夾按編號排列。詳見 [功能清單](docs/功能清單.md)、[操作說明書](docs/操作說明書.md)和[開發技術說明](docs/開發技術說明.md)。

### 2. 在工作台用 AI 整理選取的書籤

1. 到「系統設定」選擇 AI 供應商與模型，填入 API Key 並儲存。
2. 在「全部書籤」勾選要整理的書籤，點 **AI 補標籤** 或 **AI 推薦資料夾**。送出前會列出要提供給供應商的資料。
3. 在預覽中勾選要套用的建議。補標籤會保留現有標籤。資料夾建議會顯示目前位置與理由，並提出保留原位、移到現有資料夾，或建立子資料夾後移入。

### 3. 開發、建置與測試

請使用 Node.js 22.12 或更新的相容版本，在 `browser-extension/` 目錄安裝依賴並執行指令。

```bash
# 開發監聽模式：檔案變更自動重建 dist/
npm ci
npm run dev

# 編譯乾淨的開發測試目錄 dist/
npm run build

# 執行完整自動化單元與整合測試
npm test
```

## 取得協助

- **常見問題排查**：
  - **系統頁面無法收藏**時，仍可從快速收藏視窗開啟完整工作台。
  - **載入未封裝項目失敗**：確認選取的資料夾直接包含 `manifest.json` 與 `dashboard.html`。如果 `dist/` 只有 `.gitkeep`，請先建置，或改用 Release 安裝 ZIP。
  - **AI 整理失敗**時，請依畫面上的供應商錯誤訊息檢查系統設定中的模型、API Key 或帳戶狀態。
- **問題回報**：如遇到新的網域停泊樣式、書籤匯入解析異常或瀏覽器相容性問題，請附上最小可重現範例建立 Issue。

## 維護與貢獻

本專案採用純原生 ES Modules 與 Manifest V3 標準開發，核心模組集中於 `browser-extension/lib/` 目錄，並採用 [MIT License](./LICENSE) 開源授權。歡迎參與維護與擴充：

1. 調整或擴充關鍵字分類規則與 Soft-404 黑名單（`browser-extension/lib/constants.js`）。
2. 變更程式碼後執行 `npm test` 確認所有自動化測試通過。
3. 執行 `npm run build` 重建 `dist/`，再於瀏覽器重新載入擴充功能。
