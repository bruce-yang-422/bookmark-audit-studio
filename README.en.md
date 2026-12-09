<p align="center">
  <img src="./browser-extension/icons/logo.svg" alt="Bookmark Audit Studio Logo" width="76" height="76" />
</p>

<h1 align="center">Bookmark Audit Studio</h1>

<p align="center">
  <a href="./README.md">繁體中文</a> | <strong>English</strong> | <a href="https://bookmark-audit.stack-base.com/">Official website</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-1.1.0-4F46E5?style=flat-square" alt="Version 1.1.0" />
  <img src="https://img.shields.io/badge/Manifest-V3-2563EB?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge-0EA5E9?style=flat-square" alt="Chrome | Edge" />
  <img src="https://img.shields.io/badge/Storage-IndexedDB%20%7C%20100%25%20Local-10B981?style=flat-square" alt="IndexedDB 100% Local" />
  <img src="https://img.shields.io/badge/AI%20Optional-Gemini%20%7C%20OpenAI%20%7C%20Claude-7C3AED?style=flat-square" alt="AI Optional" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-16A34A?style=flat-square" alt="MIT License" /></a>
</p>

**Bookmark Audit Studio** is a Chrome and Edge Manifest V3 extension for checking bookmark links, extracting summaries, and organizing tags and browser folders. The workspace stores bookmark data locally in IndexedDB and exports CSV, JSON, Markdown, and browser bookmark HTML. Optional AI actions use the provider you configure to analyze selected bookmarks.

---

## What the Project Does

Built around a **Full-Screen Dashboard (`dashboard.html`) + Local IndexedDB + Background Service Worker** architecture:

- **Toolbar quick save**: Save the active tab to a browser folder, fill in tags from site content, add notes, and optionally check the link after saving. The compact popup shares language and theme settings with the workspace.
- **Full-screen workspace (Dashboard)**:
  - Use **Open workspace** in the quick bookmark popup, or open Extension Options to reach the full workspace.
  - **Top KPI Cards**: Real-time totals for bookmarks, valid URLs & survival rate, dead/anomalous links, and classified vs. unclassified ratio.
  - **Sidebar navigation and folder shortcuts**: Home, All bookmarks, Link checks, Tags, Folders and sync, Needs attention, To organize, and Settings.
  - **Data Grid**: Multi-column sorting, instant keyword search, status/category/folder filters, slide-over record detail editor (with live Chrome bookmark title/URL sync and folder move), and bulk actions (recheck, re-categorize, move to browser folder, export, delete).
  - **Scan exceptions**: Exclude individual bookmarks or selected groups from checks. Use the status filter in All bookmarks to review or remove exceptions.
- **Multi-Source Import, Live Folder Control & Cross-Machine Workflow**:
  - **Live Chrome/Edge Bookmarks & Folder Control**: Read via `chrome.bookmarks.getTree()`, create/rename/move/delete real browser folders and bookmarks directly from the dashboard, and one-click write back or reorganize categorized bookmarks into Chrome/Edge.
  - **External HTML Import**: Drag and drop `bookmarks*.html` exports (replace or append mode), preserving nested `<DL>` / `<H3>` folder paths.
  - **CSV and JSON round trips** support merging, appending, or replacing workspace data. Keep each row's `record_uid` and original URL when importing edits in merge mode so the workspace can match the right bookmark.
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
- **Local rules and optional AI organization** support custom category rules and tags based on site content. Configure Gemini, OpenAI, or Claude to preview tag and folder suggestions for selected bookmarks.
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

### 1. Load the extension in Chrome / Edge

Download and extract the installation ZIP from [GitHub Releases](https://github.com/bruce-yang-422/bookmark-audit-studio/releases/latest).

The repository tracks the built `browser-extension/dist/` folder, which can be loaded directly. After changing the source, run `npm ci` and `npm run build` in `browser-extension/` to rebuild it.

1. Open `chrome://extensions/` in Chrome (or `edge://extensions/` in Edge).
2. Turn on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`, or select `browser-extension/dist` if you built from source.
4. Click the extension icon to open the quick bookmark popup for the active tab. Choose a browser folder, edit tags and notes, or recheck a saved link. Select **Open workspace** to continue in the full workspace, with details opened when a matching record exists. Click the theme icon next to the language selector to cycle through Light, Dark, and System.
5. To search or check bookmarks in the workspace, use **Read browser bookmarks** or **Import HTML**. Open **Details** on a bookmark to see its HTTP status, redirects, and summary. The folder page displays the browser hierarchy as nested cards and lets you stage several moves before saving. The Tags page can fill in tags using site content.

For AI-assisted folder organization, start with the HTML exported from the workspace home. Ask the AI to preserve `DATA-BOOKMARK-ID`, titles, and URLs. Native Chrome or Edge bookmark HTML also works. Browser import can leave existing bookmarks in place, so keep a backup before replacing them. After reorganizing, use the scan task center’s browser bookmark sync to refresh the workspace. To give AI more context, use the workspace workflow to export CSV or JSON with existing tags and summaries. Keep `record_uid` and the original URL when editing. Import the result, then preview and apply it in Bookmark folders. When writing back by folder path, root-level shortcuts go directly into the selected destination and numbered folders are ordered numerically. See the [feature list](docs/功能清單.md), [user guide](docs/操作說明書.md), and [developer guide](docs/開發技術說明.md).

### 2. Organize selected bookmarks with AI

1. Open **Settings**, choose an AI provider and model, and save your API key.
2. In **All bookmarks**, select bookmarks and choose **Suggest tags with AI** or **Suggest folders with AI**. The workspace lists the data it will send to the provider before you confirm.
3. Review and select the suggestions to apply. Tag suggestions preserve existing tags. Folder suggestions show the current location and reason, and can recommend keeping the bookmark in place, moving it to an existing folder, or creating a subfolder and moving it there.

### 3. Develop, Build, and Test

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
  - **Can't save a browser settings page**: The popup shows an explanation and still offers access to the workspace.
  - **Load unpacked error**: Select the folder that directly contains `manifest.json` and `dashboard.html`. If `dist/` contains only `.gitkeep`, build from source first or use the Release installation ZIP.
  - **AI organization fails**: Check the provider error shown in the workspace, then review your model, API key, or account status.
- **Reporting Issues**: When filing a bug report or new soft-404 pattern, please include sample HTML or reproduction steps in an issue.

## Maintainers and Contributing

Written in dependency-free ES Modules for Manifest V3, with pure database, parsing, analysis, classification, and export modules under `browser-extension/lib/`. Licensed under the [MIT License](./LICENSE). Contributions are welcome:

1. Refine classification rules or soft-404 / domain parking signatures in `browser-extension/lib/constants.js`.
2. Run `npm test` after making changes to verify all tests pass.
3. Run `npm run build` to regenerate `dist/`, then reload the extension in your browser.
