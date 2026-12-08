<p align="center">
  <img src="./browser-extension/icons/logo.svg" alt="Bookmark Audit Studio Logo" width="76" height="76" />
</p>

<h1 align="center">Bookmark Audit Studio</h1>

<p align="center">
  <a href="./README.md">繁體中文</a> | <strong>English</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-4F6BF6?style=flat-square" alt="Version 1.0.0" />
  <img src="https://img.shields.io/badge/Manifest-V3-2563EB?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-0EA5E9?style=flat-square" alt="Chrome | Edge" />
  <img src="https://img.shields.io/badge/Storage-IndexedDB%20%7C%20100%25%20Local-10B981?style=flat-square" alt="IndexedDB 100% Local" />
  <img src="https://img.shields.io/badge/AI%20Optional-Gemini%20%7C%20OpenAI%20%7C%20Claude-7C3AED?style=flat-square" alt="AI Optional" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-16A34A?style=flat-square" alt="MIT License" /></a>
</p>

**Bookmark Audit Studio**（書籤檢測分類工作室）is a **standalone Chrome / Edge Manifest V3** browser extension combining a **Full-Screen Workspace (Dashboard)**, **URL Health Audit**, and **Content Summarization & Knowledge Catalog Organizer**. Instead of a cramped popup window, clicking the toolbar icon opens a dedicated full-screen workspace (`dashboard.html`) backed by local **IndexedDB**—requiring zero external servers—with batch link health checks, weighted 300-character summaries, rule/AI classification, live browser folder management, and CSV / JSON / Markdown / HTML exports and round-trip imports.

---

## What the Project Does

Built around a **Full-Screen Dashboard (`dashboard.html`) + Local IndexedDB + Background Service Worker** architecture:

- **Popup-Free Full-Screen Workspace (Dashboard)**:
  - Clicking the toolbar icon (`chrome.action.onClicked`) or opening Extension Options launches or focuses the dedicated `dashboard.html` workspace tab.
  - **Top KPI Cards**: Real-time totals for bookmarks, valid URLs & survival rate, dead/anomalous links, and classified vs. unclassified ratio.
  - **Sidebar navigation and folder shortcuts**: Home, All bookmarks, Link checks, Tags, Folders and sync, Needs attention, To organize, and Settings.
  - **Data Grid**: Multi-column sorting, instant keyword search, status/category/folder filters, slide-over record detail editor (with live Chrome bookmark title/URL sync and folder move), and bulk actions (recheck, re-categorize, move to browser folder, export, delete).
- **Multi-Source Import, Live Folder Control & Cross-Machine Workflow**:
  - **Live Chrome/Edge Bookmarks & Folder Control**: Read via `chrome.bookmarks.getTree()`, create/rename/move/delete real browser folders and bookmarks directly from the dashboard, and one-click write back or reorganize categorized bookmarks into Chrome/Edge.
  - **External HTML Import**: Drag and drop `bookmarks*.html` exports (replace or append mode), preserving nested `<DL>` / `<H3>` folder paths.
  - **CSV / JSON Round-Trip & External Editing**: Export **CSV (`.csv`, UTF-8 BOM)** or **JSON (`.json`)**, bulk-edit categories, site titles, folders, tags, and notes in Excel, Google Sheets, or VS Code, then import back in *Merge/Update Existing*, *Replace*, or *Append* mode—and write directly into Chrome/Edge bookmarks.
- **Granular 8-State Link Classification**:

| Status (`check_result`) | Technical Criteria | Validity (`is_valid`) | Management Action |
| :--- | :--- | :---: | :--- |
| `VALID` | HTTP 2xx passing content authenticity checks | `true` | Stored with 300-char summary and auto-classified |
| `DEAD_404` | HTTP `404` / `410` | `false` | Sent to Cleanup Zone with optional Wayback Machine lookup |
| `DEAD_UNREACHABLE` | DNS resolution failure or refused connection | `false` | Sent to Cleanup Zone with optional Wayback Machine lookup |
| `TIMEOUT` | Exceeds configured timeout (default `8s`) | `false` | Auto-retried in low-priority queue + one-click *Retry Timeouts* |
| `SSL_ERROR` | Expired or invalid HTTPS certificate | `false` | Flagged with warning badge for manual review |
| `SOFT_404_PARKED` | HTTP 200 serving domain-for-sale, parking, or soft-404 pages | `false` | Filtered via multilingual parking & soft-404 rules |
| `DOMAIN_CHANGED` | HTTP 200 with mismatched title and minimal body text | `false` | Flags repurposed or hijacked domains |
| `BLOCKED_WAF` | HTTP `403` / `429` / `503` or Cloudflare challenge | `unknown` | Routed to hidden background tab render fallback |

- **Weighted 300-Character Essence Summary**: Strips `<script>`, `<style>`, `<nav>`, `<footer>`, and `<aside>` noise, then combines `<title>`, `<meta name="description">` / `og:description`, and `<main>` / `<article>` / `<h1>`–`<h3>` / `<p>` text with automatic UTF-8 / Big5 / GBK charset detection.
- **Built-in Rule Engine + Optional AI Classification**: Includes customizable keyword scoring rules and original folder-to-category mapping. Users can optionally configure their own **Gemini, OpenAI, or Claude API Key** (stored locally in `chrome.storage.local`) to batch-classify valid unclassified bookmarks.
- **Settings & Rules JSON Backup / Restore**: Export and import all scanner parameters, personalized UI preferences (sorting, pagination, export grouping), and custom classification rules as JSON (API keys are excluded by default for safety, with opt-in export support).
- **Flexible Report Exports**: Export all, valid-only, invalid-only, or single-category slices as **Markdown (`.md`)** (grouped by category or original folder), **JSON (`.json`)**, **CSV (`.csv`)**, or cleaned **Netscape Bookmarks (`.html`)** ready to re-import into Chrome/Edge.

## Why the Project Is Useful

- **100% Local & Standalone**: Uses native **IndexedDB** to handle thousands of bookmarks, 300-character summaries, tags, and scan checkpoints smoothly without deploying any backend service.
- **Ergonomic Large-Scale Auditing**: A full-screen data grid with sorting, filtering, bulk operations, and a dedicated Dead Link Cleanup Zone makes triaging years of bookmarks practical.
- **Bandwidth-Safe & Accurate**: Streams only the first 50KB of each page, filters soft-404 parking domains, recovers dead links via Wayback Machine, and handles WAF-protected pages via background tabs.

<p align="center">
  <img src="./assets/banner.en.svg" alt="Bookmark Audit Studio 4-Stage Local Workflow" width="100%" />
</p>

## Getting Started

### 1. Load the Unpacked Extension in Chrome / Edge

1. Open `chrome://extensions/` in Chrome (or `edge://extensions/` in Edge).
2. Turn on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `browser-extension/dist` directory.
4. Click the extension icon to open the home page. Alongside workspace statistics, it provides an AI organization workflow. Download the browser-native HTML file, such as `bookmarks_2026_12_8.html`, and copy the prompt for your AI tool. Review the result and keep the original backup. In your browser's bookmark manager, manually remove the bookmarks you want to replace and import the organized HTML.
5. To search or check bookmarks in the workspace, use **Read browser bookmarks** or **Import HTML**. Open **Details** on a bookmark to see its HTTP status, redirects, and summary. The folder page displays the browser hierarchy as nested cards and lets you stage several moves before saving. The Tags page can fill in tags using site content.

See the [feature list](browser-extension/功能清單.md), [user guide](browser-extension/操作說明書.md), and [developer guide](browser-extension/開發技術說明.md).

### 2. Develop, Build, and Test

Use Node.js 22.12 or a later compatible version. Run these commands in `browser-extension/`.

```bash
# Watch source files and rebuild dist/ automatically
npm ci
npm run dev

# Build clean unpacked development folder into dist/
npm run build

# Run full unit & integration test suite (validates bookmarks_2026_12_8.html)
npm test
```

You can also inspect bookmark file stats or run a quick live CLI sample check:

```bash
node browser-extension/tests/run-bookmark-test.mjs
node browser-extension/tests/run-bookmark-test.mjs --live --limit 10
```

## Getting Help

- **Troubleshooting**:
  - **No popup appears when clicking the icon**: By design, clicking the toolbar icon opens or focuses the full-screen `dashboard.html` tab.
  - **Load unpacked error**: Ensure you select `browser-extension/dist` (which contains `manifest.json` and `dashboard.html`).
  - **AI classification prompts for API key**: AI classification is optional—open **Settings** in the sidebar to configure your own Gemini (`gemini-3.5-flash-lite`), OpenAI (`gpt-6-luna`), or Claude (`claude-haiku-5-5`) API key.
- **Reporting Issues**: When filing a bug report or new soft-404 pattern, please include sample HTML or reproduction steps in an issue.

## Maintainers and Contributing

Written in dependency-free ES Modules for Manifest V3, with pure database, parsing, analysis, classification, and export modules under `browser-extension/lib/`. Licensed under the [MIT License](./LICENSE). Contributions are welcome:

1. Refine classification rules or soft-404 / domain parking signatures in `browser-extension/lib/constants.js`.
2. Run `npm test` after making changes to verify all tests pass.
3. Run `npm run build` to regenerate `dist/`, then reload the extension in your browser.
