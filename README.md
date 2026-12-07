<p align="center">
  <img src="./browser-extension/icons/logo.svg" alt="書籤檢測分類工作室（Bookmark Audit Studio）Logo" width="76" height="76" />
</p>

<h1 align="center">書籤檢測分類工作室（Bookmark Audit Studio）</h1>

<p align="center">
  <strong>繁體中文</strong> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-4F6BF6?style=flat-square" alt="Version 1.0.0" />
  <img src="https://img.shields.io/badge/Manifest-V3-2563EB?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-0EA5E9?style=flat-square" alt="Chrome | Edge" />
  <img src="https://img.shields.io/badge/Storage-IndexedDB%20%7C%20100%25%20Local-10B981?style=flat-square" alt="IndexedDB 100% Local" />
  <img src="https://img.shields.io/badge/AI%20Optional-Gemini%20%7C%20OpenAI%20%7C%20Claude-7C3AED?style=flat-square" alt="AI Optional" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-16A34A?style=flat-square" alt="MIT License" /></a>
</p>

**書籤檢測分類工作室（Bookmark Audit Studio）**是一款基於 **Chrome / Edge Manifest V3** 的**全獨立本地運行（Standalone）**瀏覽器擴充套件，整合 **全螢幕獨立後台（Dashboard / Workspace）＋ 網址存活稽核（Audit / Health Check）＋ 內容摘要與知識庫分類（Catalog / Organizer）** 三大核心能力。取消傳統狹小的 Popup 彈窗，點擊工具列圖示即可開啟全螢幕工作台（`dashboard.html`），無需外部伺服器，即可完成批次存活稽核、前 300 字摘要擷取、知識庫標籤分類、瀏覽器資料夾雙向同步與 CSV／JSON／Markdown／HTML 報表匯出及匯回編輯。

---

## 專案在做什麼

本擴充套件以 **全螢幕管理後台（`dashboard.html`）＋ 本地 IndexedDB 資料庫 ＋ Background Service Worker** 三層架構運作：

- **全螢幕獨立後台（Dashboard / Workspace）**：
  - 點擊瀏覽器工具列圖示（`chrome.action.onClicked`）或擴充套件選項頁，直接開啟或聚焦專屬全螢幕管理後台，並針對 `1920×1080`、`1920×1200`、`2560×1664`、2K 與 4K 螢幕優化最大寬度置中排版。
  - **頂部 KPI 儀表板與全域進度橫幅**：即時呈現總書籤數、有效網址數與存活率、失效／異常數、已分類／未分類比例，以及即時批次／重測進度條。
  - **左側六大模組與快速分類樹**：涵蓋「全部書籤」、「檢測任務中心」、「分類標籤管理」、「資料夾與同步」、「失效清理區」、「系統設定」（`未分類` 統一置底分隔顯示）。
  - **主資料表格（Data Grid）**：支援多欄位排序、即時關鍵字搜尋、依狀態／分類／資料夾篩選、側滑詳細編輯抽屜（可同步更新瀏覽器書籤標題與網址），以及批次重新檢測、批次修改分類、批次移至瀏覽器資料夾、批次匯出與批次刪除。
- **三軌書籤來源、資料夾雙向控制與跨電腦編輯**：
  - **一鍵讀取與即時控制瀏覽器書籤**：透過 `chrome.bookmarks` API 讀取書籤樹，支援直接在後台新增／改名／移動／刪除瀏覽器資料夾、新增書籤，以及一鍵依分類或原路徑寫回／重組瀏覽器書籤。
  - **外部 HTML 匯入**：支援拖曳或上傳 `bookmarks*.html`（支援覆蓋或附加模式），完整保留巢狀 `<DL>`／`<H3>` 資料夾路徑。
  - **CSV / JSON 報表雙向編輯與跨電腦還原**：支援匯出 UTF-8 BOM **CSV (`.csv`)** 與 **JSON (`.json`)**，可直接在 Excel、Google Sheets 或 VS Code 批次修改分類、網站名稱、資料夾、標籤與備註，再透過「合併更新現有欄位」、「覆蓋資料庫」或「附加資料」模式匯回套用。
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
- **內建分類引擎與選配 AI 輔助**：支援自訂關鍵字規則庫與原始資料夾映射；於系統設定頁預留選填的 **Gemini (`gemini-3.5-flash-lite`)**、**OpenAI (`gpt-6-luna`)**、**Claude (`claude-haiku-5-5`)** API Key（僅存於本機），可一鍵批次對「有效且未分類」書籤進行 AI 分類與標籤標註。
- **個人化設定與規則 JSON 備份／還原**：一鍵匯出與還原所有檢測參數、介面偏好（排序、分頁、匯出分層）與分類規則庫（預設不匯出 API Key 以策安全，亦可手動勾選包含）。

## 為什麼這個專案有用

- **零外部伺服器依賴**：完全在本地瀏覽器透過 **IndexedDB** 與 `chrome.storage.local` 持久化數千至數萬筆書籤明細與斷點進度（具 `inFlightIds` 重啟復原保險，確保 100% 不漏筆）。
- **開闊的全螢幕工作台體驗**：相較受限於小尺寸的 Popup 視窗，全螢幕表格能流暢進行網址存活稽核、多維搜尋排序、知識庫分類整理、資料夾重組與失效清理。
- **低頻寬且高準確率**：每個頁面僅串流讀取前 50KB HTML，結合 Soft-404 過濾、中文 Cloudflare WAF 辨識、背景分頁補抓與 Wayback Machine 快照補救，大幅降低誤判。

<p align="center">
  <img src="./assets/banner.svg" alt="書籤檢測分類工作室（Bookmark Audit Studio）功能總覽 Banner" width="100%" />
</p>

## 快速開始

### 1. 在 Chrome / Edge 載入未封裝開發版

1. 開啟瀏覽器前往 `chrome://extensions/`（Edge 為 `edge://extensions/`）。
2. 開啟右上角 **「開發人員模式」**。
3. 點擊 **「載入未封裝項目」**，選擇 `browser-extension/dist` 資料夾。
4. 直接點擊瀏覽器右上角的擴充套件圖示，即可開啟全螢幕 **書籤檢測分類工作室**（`dashboard.html`）：
   - 點擊 **「🌐 一鍵讀取瀏覽器書籤」** 或 **「📂 匯入 bookmarks.html」** 載入書籤。
   - 點擊 **「開始檢測」** 執行背景批次檢測，完成後可至「分類標籤管理」、「資料夾與同步」、「失效清理區」整理，或點擊 **「📤 匯出 / 匯入報表 (CSV / JSON)」** 進行下載與外部編輯回寫。

### 2. 開發建置、打包發布與測試指令

需求環境：**Node.js 18+**（零外部 npm 相依套件，無需執行 `npm install`）。請在 `browser-extension/` 目錄下執行：

```bash
# 開發監聽模式：檔案變更自動重建 dist/
npm run dev

# 編譯乾淨的開發測試目錄 dist/
npm run build

# 建置 dist/ 並封裝發布壓縮檔至 releases/bookmark-audit-studio-v1.0.0.zip
npm run pack

# 執行完整自動化單元與整合測試
npm test
```

## 取得協助

- **常見問題排查**：
  - **點擊圖示沒看到彈窗**：本工具採用全螢幕工作室設計，點擊圖示會直接開啟或切換至 `dashboard.html` 分頁。
  - **載入未封裝項目失敗**：請確認選擇的是 `browser-extension/dist` 目錄（內含 `manifest.json` 與 `dashboard.html`）。
  - **AI 輔助分類提示未設定金鑰**：此為選配功能，請至左側 **「⚙️ 系統設定」** 選擇 Gemini、OpenAI 或 Claude 並填入您自己的 API Key。
- **問題回報**：如遇到新的網域停泊樣式、書籤匯入解析異常或瀏覽器相容性問題，請附上最小可重現範例建立 Issue。

## 維護與貢獻

本專案採用純原生 ES Modules 與 Manifest V3 標準開發，核心模組集中於 `browser-extension/lib/` 目錄，並採用 [MIT License](./LICENSE) 開源授權。歡迎參與維護與擴充：

1. 調整或擴充關鍵字分類規則與 Soft-404 黑名單（`browser-extension/lib/constants.js`）。
2. 變更程式碼後執行 `npm test` 確認所有自動化測試通過。
3. 執行 `npm run pack` 驗證開發目錄 `dist/` 與發布套件 `releases/bookmark-audit-studio-v1.0.0.zip` 建置無誤。
