import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHECK_RESULT, DEFAULT_CLASSIFICATION_RULES, MAX_SUMMARY_LENGTH } from '../lib/constants.js';
import { parseBookmarksHtml, parseBookmarksHtmlWithDOM, parseChromeBookmarkTree } from '../lib/bookmark-parser.js';
import { analyzePageContent, buildWeightedSummary, isLoginOrAuthPage, sanitizeHtmlForDomParser } from '../lib/content-analyzer.js';
import { classifyAllRecords, classifyBatchWithAI, classifyBookmark, mapFolderToCategory } from '../lib/classifier.js';
import { exportConfigToJsonString, parseAndValidateConfigJson } from '../lib/config-io.js';
import {
  ensureChromeFolderPath,
  extractChromeFolders,
  isDescendantFolder,
  splitFolderSegments,
} from '../lib/chrome-bookmarks.js';
import {
  buildJsonPayload,
  exportToCsvString,
  exportToJsonString,
  exportToMarkdownString,
  exportToNetscapeHtmlString,
  parseExportedBookmarksCsv,
  parseExportedBookmarksJson,
} from '../lib/exporter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(extRoot, '..');
const testBookmarksPath = path.join(workspaceRoot, 'bookmarks_2026_12_8.html');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

console.log('\n=== 書籤檢測分類工作室 (Bookmark Audit Studio) Test Suite ===\n');

// 1. Extension entry points
await test('manifest.json opens the popup and keeps the dashboard options page', () => {
  const manifestPath = path.join(extRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.equal(manifest.options_ui.page, 'dashboard.html');
  assert.equal(manifest.options_ui.open_in_tab, true);

  for (const perm of ['bookmarks', 'storage', 'tabs', 'scripting', 'downloads']) {
    assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
  }
  assert.ok(manifest.host_permissions.includes('<all_urls>'));

  const filesToCheck = [
    'dashboard.html',
    'dashboard/dashboard.css',
    'dashboard/dashboard.js',
    manifest.background.service_worker,
    'lib/idb.js',
    'lib/classifier.js',
    'offscreen/offscreen.html',
    'offscreen/offscreen.js',
    ...Object.values(manifest.icons),
  ];

  for (const rel of filesToCheck) {
    const abs = path.join(extRoot, rel);
    assert.ok(fs.existsSync(abs), `Missing referenced file: ${rel}`);
    assert.ok(fs.statSync(abs).size > 0, `Empty referenced file: ${rel}`);
  }
});

// 2. Parse real bookmarks_2026_12_8.html
await test('parseBookmarksHtml accurately parses all 688 bookmarks and 53 folders in bookmarks_2026_12_8.html', () => {
  assert.ok(fs.existsSync(testBookmarksPath), 'Test file bookmarks_2026_12_8.html not found');
  const html = fs.readFileSync(testBookmarksPath, 'utf8');

  const parsed = parseBookmarksHtml(html, { deduplicateUrls: false });
  assert.equal(parsed.items.length, 688);
  assert.equal(parsed.folderCount, 53);
  assert.equal(parsed.skippedCount, 0);
  assert.equal(parsed.items[0].source, 'html_import');
  assert.equal(parsed.items[0].folder_path, '書籤列');

  const chatgpt = parsed.items.find((x) => x.original_url === 'https://chat.openai.com/');
  assert.equal(chatgpt?.folder_path, '書籤列 / Ai工具');

  const deepItems = parsed.items.filter((x) => x.folder_path === '書籤列 / 網誌 / yam天空部落 / Model');
  assert.equal(deepItems.length, 5);

  const wnacg = parsed.items.find((x) => x.original_url === 'https://www.wnacg.com/albums-index-cate-10.html');
  assert.ok(wnacg.bookmark_title.includes('< 雜誌&短篇 <'));

  const rootItem = parsed.items.find((x) => x.original_url === 'http://tw.piliapp.com/tw-highway/');
  assert.equal(rootItem?.folder_path, '未分類');

  const deduped = parseBookmarksHtml(html, { deduplicateUrls: true });
  assert.equal(deduped.items.length, 663);
  assert.equal(deduped.duplicateCount, 25);
});

// 3. Chrome Bookmarks Tree Parser preserves chrome_bookmark_id
await test('parseChromeBookmarkTree preserves source and chrome_bookmark_id', () => {
  const mockTree = [
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          title: '書籤列',
          children: [
            {
              id: '2',
              title: '開發技術',
              children: [
                { id: '99', title: 'MDN', url: 'https://developer.mozilla.org/', dateAdded: 1700000000000 },
                { id: '100', title: 'JS', url: 'javascript:void(0)' },
              ],
            },
          ],
        },
      ],
    },
  ];
  const res = parseChromeBookmarkTree(mockTree);
  assert.equal(res.items.length, 1);
  assert.equal(res.skippedCount, 1);
  assert.equal(res.items[0].source, 'chrome_bookmarks');
  assert.equal(res.items[0].chrome_bookmark_id, '99');
  assert.equal(res.items[0].folder_path, '書籤列 / 開發技術');
});

// 4. Rule-based Classifier & Folder Mapping
await test('classifyBookmark & mapFolderToCategory accurately categorize bookmarks from bookmarks_2026_12_8.html', () => {
  const html = fs.readFileSync(testBookmarksPath, 'utf8');
  const parsed = parseBookmarksHtml(html);

  const claude = parsed.items.find((x) => x.original_url === 'https://claude.ai/new');
  assert.equal(classifyBookmark(claude, DEFAULT_CLASSIFICATION_RULES), 'AI 工具');

  const pchome = parsed.items.find((x) => x.original_url === 'https://shopping.pchome.com.tw/');
  assert.equal(classifyBookmark(pchome, DEFAULT_CLASSIFICATION_RULES), '購物電商');

  assert.equal(mapFolderToCategory('書籤列 / 攝影 / 婚禮攝影'), '攝影');
  assert.equal(mapFolderToCategory('書籤列'), '未分類');

  // Respect manually locked categories
  const locked = [{ ...claude, category: '自訂核心工具', category_locked: true }];
  const kept = classifyAllRecords(locked, DEFAULT_CLASSIFICATION_RULES, { forceOverwrite: false });
  assert.equal(kept[0].category, '自訂核心工具');

  const forced = classifyAllRecords(locked, DEFAULT_CLASSIFICATION_RULES, { forceOverwrite: true });
  assert.equal(forced[0].category, 'AI 工具');
});

// 5. Weighted 300-char summary extraction
await test('analyzePageContent strips noise tags and builds <=300 char summary with detected_title', () => {
  const sampleHtml = `
    <!doctype html>
    <html>
      <head>
        <title>深入理解瀏覽器渲染機制 - Example Tech</title>
        <meta name="description" content="本文詳細解析從 DOM 樹建立、樣式計算到版面配置與繪製的完整瀏覽器渲染流程。">
        <style>.nav { color: red; }</style>
        <script>console.log("NOISE_SCRIPT_TEXT");</script>
      </head>
      <body>
        <nav>首頁 登入 註冊</nav>
        <aside>廣告側欄</aside>
        <main><article><h1>核心渲染管線</h1><p>解析 HTML 與 CSSOM 建構 Render Tree。${'延伸技術說明'.repeat(60)}</p></article></main>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;

  const res = analyzePageContent({
    html: sampleHtml,
    bookmarkTitle: '深入理解瀏覽器渲染機制',
    originalUrl: 'https://example.com/old-article',
    finalUrl: 'https://www.example.com/new-article',
  });

  assert.equal(res.check_result, CHECK_RESULT.VALID);
  assert.equal(res.is_valid, true);
  assert.equal(res.detected_title, '深入理解瀏覽器渲染機制 - Example Tech');
  assert.ok(res.extracted_summary.length <= MAX_SUMMARY_LENGTH);
  assert.ok(!res.extracted_summary.includes('NOISE_SCRIPT_TEXT'));
  assert.ok(!res.extracted_summary.includes('首頁 登入 註冊'));
});

await test('analyzePageContent rejects Next.js Flight transport as a readable page summary', () => {
  const flightPayload = '4:I[61742,[],""]\n6:I[59121,[],""]\n5:["tag","assistants","d"]\n0:{"children":["(main-layout)",{"children":["explore",{"children":[["tag","assistants","d"],{"children":["__PAGE__",{}]}]}]}],"value":"$undefined"}';
  const result = analyzePageContent({
    html: flightPayload,
    bookmarkTitle: 'Continue',
    originalUrl: 'https://hub.continue.dev/explore/assistants',
  });

  assert.equal(result.check_result, CHECK_RESULT.BLOCKED_WAF);
  assert.equal(result.is_valid, 'unknown');
  assert.equal(result.extracted_summary, '');
  assert.equal(result.detected_title, '');
  assert.equal(result.reason, 'framework_transport_payload');
});

// 6. Soft 404 / Domain Changed / WAF detection
await test('analyzePageContent accurately detects SOFT_404_PARKED, DOMAIN_CHANGED, and BLOCKED_WAF', () => {
  const parked = analyzePageContent({
    html: '<html><head><title>Buy this domain</title></head><body>This domain is for sale on GoDaddy.</body></html>',
    bookmarkTitle: '舊站',
    originalUrl: 'http://example.org',
  });
  assert.equal(parked.check_result, CHECK_RESULT.SOFT_404_PARKED);

  const changed = analyzePageContent({
    html: '<html><head><title>Online Casino Slots 2026</title></head><body><p>Play now.</p></body></html>',
    bookmarkTitle: '台北美食地圖',
    originalUrl: 'http://old-food.tw/',
    finalUrl: 'https://casino-promo.xyz/',
  });
  assert.equal(changed.check_result, CHECK_RESULT.DOMAIN_CHANGED);

  const waf = analyzePageContent({
    html: '<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing.</body></html>',
    bookmarkTitle: 'Protected',
    originalUrl: 'https://protected.example.com/',
  });
  assert.equal(waf.check_result, CHECK_RESULT.BLOCKED_WAF);
  assert.equal(waf.is_valid, 'unknown');

  // Regression: https://notebook.google.com/ redirecting to accounts.google.com or SPA shell must be VALID
  const googleSignIn = analyzePageContent({
    html: '<html><head><title>登入 - Google 帳戶</title></head><body><p>請登入以繼續使用。</p></body></html>',
    bookmarkTitle: '筆記本',
    originalUrl: 'https://notebook.google.com/',
    finalUrl: 'https://accounts.google.com/v3/signin/identifier',
  });
  assert.equal(googleSignIn.check_result, CHECK_RESULT.VALID);
  assert.equal(googleSignIn.is_valid, true);

  const googleSpa = analyzePageContent({
    html: '<html><head><title>NotebookLM</title><script src="/a.js"></script><script src="/b.js"></script></head><body><div id="root"></div><noscript>Please enable JavaScript</noscript></body></html>',
    bookmarkTitle: '我的線上筆記',
    originalUrl: 'https://notebook.google.com/',
    finalUrl: 'https://notebooklm.google.com/',
  });
  assert.equal(googleSpa.check_result, CHECK_RESULT.VALID);
  assert.equal(googleSpa.is_valid, true);
});

// 7. Export format coverage
await test('Exporters preserve the expected JSON, Markdown, CSV, and Netscape HTML formats', () => {
  const sampleRecords = [
    {
      id: 'bm_1024',
      source: 'chrome_bookmarks',
      original_url: 'https://example.com/old-article',
      final_url: 'https://www.example.com/new-article',
      folder_path: '技術開發 / 前端架構',
      category: '開發技術',
      tags: ['渲染機制', '效能優化'],
      bookmark_title: '深入理解瀏覽器渲染機制',
      page_title: '深入理解瀏覽器渲染機制 - Example Tech',
      http_status: 200,
      check_result: CHECK_RESULT.VALID,
      is_valid: true,
      extracted_summary: '深入理解瀏覽器渲染機制 - Example Tech | 本文詳細解析完整瀏覽器渲染流程...',
      wayback_fallback_url: null,
      checked_at: '2026-12-08T00:38:00Z',
    },
    {
      id: 'bm_1025',
      source: 'html_import',
      original_url: 'http://dead-site.example.org',
      final_url: 'http://dead-site.example.org',
      folder_path: '待整理 / 舊資源',
      category: '設計靈感',
      tags: [],
      bookmark_title: '2015 設計靈感收集站',
      page_title: '',
      http_status: 0,
      check_result: CHECK_RESULT.DEAD_UNREACHABLE,
      is_valid: false,
      extracted_summary: '',
      wayback_fallback_url: 'https://web.archive.org/web/20160310/http://dead-site.example.org',
      checked_at: '2026-12-08T00:38:05Z',
    },
  ];

  const exportDate = new Date('2026-12-08T00:38:00Z');
  const jsonObj = JSON.parse(exportToJsonString(sampleRecords, { exportTime: exportDate }));
  assert.equal(jsonObj.summary.total, 2);
  assert.equal(jsonObj.summary.valid, 1);
  assert.equal(jsonObj.summary.invalid, 1);
  assert.equal(jsonObj.items[0].page_title, '深入理解瀏覽器渲染機制 - Example Tech');
  assert.deepEqual(jsonObj.items[0].tags, ['渲染機制', '效能優化']);

  const md = exportToMarkdownString(sampleRecords, { groupBy: 'category', exportTime: exportDate });
  assert.ok(md.includes('# 書籤資產盤點與分類報告'));
  assert.ok(md.includes('## 🏷️ 分類：開發技術'));
  assert.ok(md.includes('- ✅ **[深入理解瀏覽器渲染機制](https://www.example.com/new-article)** `正常有效 · HTTP 200` `標籤: 渲染機制, 效能優化`'));
  assert.ok(md.includes('## 🏷️ 分類：待清理 / 失效連結'));
  assert.ok(md.includes('- ❌ ~~[2015 設計靈感收集站](http://dead-site.example.org)~~ `無法連線 (DEAD_UNREACHABLE)`'));
  assert.ok(md.includes('🕰️ 歷史快照備份：[Wayback Machine 存檔](https://web.archive.org/web/20160310/http://dead-site.example.org)'));

  const csv = exportToCsvString(sampleRecords);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('開發技術'));
  assert.ok(csv.includes('正常有效'));
  assert.ok(csv.includes('無法連線'));

  const cleanedHtml = exportToNetscapeHtmlString(sampleRecords, { filterMode: 'valid', groupBy: 'category' });
  assert.ok(cleanedHtml.includes('<!DOCTYPE NETSCAPE-Bookmark-file-1>'));
  assert.ok(cleanedHtml.includes('https://www.example.com/new-article'));
  assert.ok(cleanedHtml.includes(`DATA-BOOKMARK-ID="${sampleRecords[0].id}"`));
  assert.ok(!cleanedHtml.includes('dead-site.example.org'));

  const validOnlyPayload = buildJsonPayload(sampleRecords, { filterMode: 'valid' });
  assert.equal(validOnlyPayload.items.length, 1);
});

// 8. Local HTTP server end-to-end check + classification
await test('End-to-end local HTTP fetch, classification, and 300-char summary extraction', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>GitHub Docs API</title><meta name="description" content="Official developer documentation"></head><body><main><p>Build integrations with REST and GraphQL APIs.</p></main></body></html>');
    } else if (req.url === '/404') {
      res.writeHead(404);
      res.end('Not Found');
    } else if (req.url === '/waf') {
      res.writeHead(403);
      res.end('Forbidden');
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const rOk = await fetch(`${base}/ok`);
    const analyzed = analyzePageContent({
      html: await rOk.text(),
      bookmarkTitle: 'GitHub API',
      originalUrl: `${base}/ok`,
      finalUrl: rOk.url,
    });
    assert.equal(analyzed.check_result, CHECK_RESULT.VALID);
    const cat = classifyBookmark(
      { bookmark_title: 'GitHub API', page_title: analyzed.detected_title, extracted_summary: analyzed.extracted_summary, original_url: `${base}/ok`, folder_path: '未分類' },
      DEFAULT_CLASSIFICATION_RULES
    );
    assert.equal(cat, '開發技術');

    const r404 = await fetch(`${base}/404`);
    assert.equal(r404.status, 404);

    const rWaf = await fetch(`${base}/waf`);
    assert.equal(rWaf.status, 403);
  } finally {
    server.close();
  }
});

// 9. DOMParser Netscape bookmark tree traversal
await test('parseBookmarksHtmlWithDOM handles Chrome HTML5 nested <DT><H3>+<DL> structure', () => {
  const mk = (tagName, { text = '', attrs = {}, children = [] } = {}) => ({
    tagName,
    textContent: text,
    children,
    getAttribute: (k) => attrs[k.toLowerCase()] ?? null,
  });

  const rootDL = mk('DL', {
    children: [
      mk('DT', {
        children: [
          mk('H3', { text: '書籤列' }),
          mk('DL', {
            children: [
              mk('DT', { children: [mk('A', { text: 'Notion', attrs: { href: 'https://www.notion.so/' } })] }),
            ],
          }),
        ],
      }),
    ],
  });

  const fakeParser = { parseFromString: () => ({ querySelector: (sel) => (sel === 'dl' ? rootDL : null) }) };
  const res = parseBookmarksHtmlWithDOM('', fakeParser);
  assert.equal(res.folderCount, 1);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].folder_path, '書籤列');
});

// 10. buildWeightedSummary edge cases
await test('buildWeightedSummary avoids duplicating title/description and handles empty inputs', () => {
  assert.equal(buildWeightedSummary({ title: '', description: '', bodyText: '' }), '');
  const s = buildWeightedSummary({
    title: 'Notion',
    description: 'Notion',
    bodyText: 'Notion is an all-in-one workspace.',
  });
  assert.equal(s, 'Notion | is an all-in-one workspace.');
});

// 11. Claude AI batch classification integration
await test('classifyBatchWithAI supports Anthropic Claude Messages API', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          {
            type: 'text',
            text: '```json\n[{"id":"bm_1","category":"開發技術","tags":["前端","渲染"]}]\n```',
          },
        ],
      }),
    };
  };

  try {
    const out = await classifyBatchWithAI(
      [
        {
          id: 'bm_1',
          folder_path: '未分類',
          bookmark_title: '瀏覽器渲染機制',
          page_title: 'Rendering Engine',
          original_url: 'https://example.com/render',
          extracted_summary: '解析 DOM 與 CSSOM 的完整渲染管線',
        },
      ],
      {
        provider: 'claude',
        apiKey: 'sk-ant-test-key',
        model: 'claude-haiku-5-5',
        existingCategories: ['開發技術', 'AI 工具'],
      }
    );

    assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
    assert.equal(capturedInit.headers['x-api-key'], 'sk-ant-test-key');
    assert.equal(capturedInit.headers['anthropic-version'], '2023-06-01');
    assert.equal(capturedInit.headers['anthropic-dangerous-direct-browser-access'], 'true');
    const bodyObj = JSON.parse(capturedInit.body);
    assert.equal(bodyObj.model, 'claude-haiku-5-5');
    for (const parameter of ['temperature', 'top_p', 'top_k']) {
      assert.equal(Object.hasOwn(bodyObj, parameter), false);
    }
    assert.equal(out.length, 1);
    assert.equal(out[0].category, '開發技術');
    const item = { id: 'bm_1', original_url: 'https://example.com/private?token=test', bookmark_title: 'Rendering', tags: ['前端'], folder_path: '個人分類' };
    await classifyBatchWithAI([item], { provider: 'claude', apiKey: 'test', organizeMode: 'tags' });
    const tagPrompt = JSON.parse(capturedInit.body).messages[0].content;
    assert.match(tagPrompt, /"hostname":"example.com".*"tags":\["前端"\]/);
    assert.doesNotMatch(tagPrompt, /token=test|個人分類/);
    await classifyBatchWithAI([item], { provider: 'claude', apiKey: 'test', organizeMode: 'folders', folders: [{ id: '7', path: '技術' }] });
    const folderPrompt = JSON.parse(capturedInit.body).messages[0].content;
    assert.match(folderPrompt, /"folders":\[\{"id":"7","path":"技術"\}\]/);
    assert.match(folderPrompt, /"currentFolder":"個人分類"/);
    assert.match(folderPrompt, /"action":"keep".*"action":"move".*"action":"create"/);
    assert.doesNotMatch(folderPrompt, /token=test/);
    globalThis.fetch = async () => ({
      ok: false, status: 400, json: async () => ({ error: { message: 'Unsupported parameter' } }),
    });
    await assert.rejects(
      classifyBatchWithAI([item], { provider: 'claude', apiKey: 'test', organizeMode: 'tags' }),
      /HTTP 400.*Unsupported parameter/
    );
    assert.deepEqual(out[0].tags, ['前端', '渲染']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// 12. Config & classification rules JSON export/import
await test('config-io exports/imports settings & rules with API key protection and range clamping', () => {
  const customSettings = {
    concurrency: 6,
    timeoutSeconds: 12,
    enableWayback: true,
    fetchWaybackSummary: false,
    enableWafTabFallback: true,
    enableTimeoutRetry: true,
    deduplicateUrls: true,
    autoClassifyOnScan: true,
    mapFolderToInitialCategory: false,
    aiProvider: 'claude',
    aiModel: 'claude-haiku-5-5',
    aiApiKey: 'sk-ant-secret-123',
    uiPageSize: 100,
    uiSortField: 'category',
    uiSortDir: 'asc',
    defaultExportGroupBy: 'folder',
  };

  const customRules = [
    { id: 'rule_fin', name: '財經投資', color: '#0ea5e9', enabled: true, keywords: ['etf', '股票', '基金'] },
  ];

  // Default export strips API key for safety
  const safeJson = exportConfigToJsonString({
    settings: customSettings,
    classificationRules: customRules,
    includeApiKey: false,
  });
  const safeObj = JSON.parse(safeJson);
  assert.equal(safeObj.schema, 'bookmark-audit-studio-config');
  assert.equal(safeObj.includes_api_key, false);
  assert.equal(safeObj.settings.aiApiKey, '');
  assert.equal(safeObj.settings.uiPageSize, 100);
  assert.equal(safeObj.classification_rules.length, 1);

  // Importing a key-stripped JSON preserves the existing local API key
  const restored = parseAndValidateConfigJson(safeJson, {
    currentSettings: { aiApiKey: 'local-existing-key' },
    currentRules: DEFAULT_CLASSIFICATION_RULES,
  });
  assert.equal(restored.importedSettings, true);
  assert.equal(restored.importedRulesCount, 1);
  assert.equal(restored.settings.aiApiKey, 'local-existing-key');
  assert.equal(restored.settings.concurrency, 6);
  assert.equal(restored.settings.aiProvider, 'claude');
  assert.equal(restored.classificationRules[0].name, '財經投資');

  // Opt-in export includes API key
  const fullJson = exportConfigToJsonString({
    settings: customSettings,
    classificationRules: customRules,
    includeApiKey: true,
  });
  assert.equal(JSON.parse(fullJson).settings.aiApiKey, 'sk-ant-secret-123');

  // Out-of-range values are clamped safely
  const clamped = parseAndValidateConfigJson(
    JSON.stringify({ settings: { concurrency: 99, timeoutSeconds: 1, aiProvider: 'unknown_llm' } }),
    { currentSettings: customSettings, currentRules: customRules }
  );
  assert.equal(clamped.settings.concurrency, 10);
  assert.equal(clamped.settings.timeoutSeconds, 3);
  assert.equal(clamped.settings.aiProvider, 'claude');

  // Invalid JSON throws a friendly error
  assert.throws(() => parseAndValidateConfigJson('{bad json'), /JSON 格式無效/);
});

// 13. Chrome bookmark folder helpers & cycle detection
await test('chrome-bookmarks helpers extract folders, prevent cycles, and ensure nested paths', async () => {
  const mockTree = [
    {
      id: '0',
      title: '',
      children: [
        {
          id: '1',
          parentId: '0',
          title: '書籤列',
          children: [
            {
              id: '10',
              parentId: '1',
              title: '工作',
              children: [
                { id: '11', parentId: '10', title: 'AI 工具', children: [{ id: '100', title: 'Claude', url: 'https://claude.ai/' }] },
              ],
            },
          ],
        },
        { id: '2', parentId: '0', title: '其他書籤', children: [] },
      ],
    },
  ];

  const folders = extractChromeFolders(mockTree);
  assert.equal(folders.length, 4);
  assert.equal(folders[0].isSystem, true);
  assert.equal(folders[1].path, '書籤列 / 工作');
  assert.equal(folders[2].path, '書籤列 / 工作 / AI 工具');
  assert.equal(folders[2].directBookmarks, 1);
  assert.equal(folders[2].isSystem, false);

  // Cycle protection
  assert.equal(isDescendantFolder(folders, '10', '10'), true);
  assert.equal(isDescendantFolder(folders, '11', '10'), true);
  assert.equal(isDescendantFolder(folders, '2', '10'), false);

  // Split path segments stripping leading root
  assert.deepEqual(splitFolderSegments('書籤列 / 攝影 / 婚禮攝影'), ['攝影', '婚禮攝影']);

  // ensureChromeFolderPath creates missing nested folders and reuses existing ones
  const childrenByParent = new Map([
    ['1', [{ id: '10', title: '工作' }]],
    ['10', []],
  ]);
  let nextId = 50;
  const mockApi = {
    getChildren: async (pid) => childrenByParent.get(String(pid)) || [],
    create: async ({ parentId, title }) => {
      const node = { id: String(nextId++), parentId: String(parentId), title };
      const list = childrenByParent.get(String(parentId)) || [];
      list.push(node);
      childrenByParent.set(String(parentId), list);
      childrenByParent.set(node.id, []);
      return node;
    },
  };

  const res = await ensureChromeFolderPath(mockApi, '1', ['工作', '設計靈感', 'UI']);
  assert.equal(res.createdFolders, 2);
  const res2 = await ensureChromeFolderPath(mockApi, '1', ['工作', '設計靈感', 'UI']);
  assert.equal(res2.createdFolders, 0);
  assert.equal(res2.folderId, res.folderId);
});

// 14. Cross-machine full workspace JSON export -> import round-trip
await test('parseExportedBookmarksJson restores checked bookmarks, summaries, categories, and embedded config', () => {
  const sample = [
    {
      id: 'bm_42',
      source: 'chrome_bookmarks',
      original_url: 'https://claude.ai/new',
      final_url: 'https://claude.ai/new',
      folder_path: '書籤列 / Ai工具',
      category: 'AI 工具',
      category_locked: true,
      tags: ['LLM', '主力'],
      bookmark_title: 'Claude',
      page_title: 'Claude',
      http_status: 200,
      check_result: CHECK_RESULT.VALID,
      is_valid: true,
      extracted_summary: 'Claude | Next-generation AI assistant.',
      wayback_fallback_url: null,
      notes: '跨電腦測試備註',
      checked_at: '2026-12-08T01:00:00Z',
    },
  ];

  const jsonStr = exportToJsonString(sample, {
    includeWorkspaceConfig: true,
    settings: { concurrency: 5, aiProvider: 'claude', aiApiKey: 'should-not-leak' },
    classificationRules: DEFAULT_CLASSIFICATION_RULES,
  });

  const restored = parseExportedBookmarksJson(jsonStr);
  assert.equal(restored.items.length, 1);
  assert.equal(restored.items[0].category, 'AI 工具');
  assert.equal(restored.items[0].category_locked, true);
  assert.deepEqual(restored.items[0].tags, ['LLM', '主力']);
  assert.equal(restored.items[0].notes, '跨電腦測試備註');
  assert.equal(restored.items[0].extracted_summary, 'Claude | Next-generation AI assistant.');
  assert.equal(restored.embeddedSettings.concurrency, 5);
  assert.equal(restored.embeddedSettings.aiApiKey, '');
  assert.ok(restored.embeddedRules.length > 0);
});

// 15. Regression suite from real production scan report (bookmark-report-all-2026-12-07)
await test('Real-world scan anomalies: Chinese WAF, HugeDomains/ww38 parking, multilingual same-domain, brand family, CSP sanitize', () => {
  // 1. CSP sanitizer strips inline event handlers and scripts before DOMParser
  const dirty = '<html><body onload="evil()"><img src=x onerror="alert(1)"><script>bad()</script><p>Safe</p></body></html>';
  const safe = sanitizeHtmlForDomParser(dirty);
  assert.ok(!/\bon(load|error)\s*=/i.test(safe));
  assert.ok(!/<script/i.test(safe));
  assert.ok(safe.includes('<p>Safe</p>'));

  // 2. Traditional Chinese Cloudflare / browser-check WAF ("請稍候...", "瀏覽器安全檢查中...") -> BLOCKED_WAF with clean empty summary
  const cfZh = analyzePageContent({
    html: '<html><head><title>請稍候...</title></head><body>請稍候...</body></html>',
    bookmarkTitle: 'Grok',
    originalUrl: 'https://grok.com/',
    finalUrl: 'https://grok.com/',
  });
  assert.equal(cfZh.check_result, CHECK_RESULT.BLOCKED_WAF);
  assert.equal(cfZh.extracted_summary, '');

  const eynyWaf = analyzePageContent({
    html: '<html><head><title>瀏覽器安全檢查中...</title></head><body><p>瀏覽器安全檢查中... Please wait while we verify your browser window.</p></body></html>',
    bookmarkTitle: '伊莉討論區',
    originalUrl: 'http://www75.eyny.com/forum.php',
    finalUrl: 'https://www75.eyny.com/forum.php',
  });
  assert.equal(eynyWaf.check_result, CHECK_RESULT.BLOCKED_WAF);
  assert.equal(eynyWaf.is_valid, 'unknown');
  assert.equal(eynyWaf.extracted_summary, '');

  // 3. HugeDomains parking even behind Cloudflare "請稍候..." -> SOFT_404_PARKED
  const huge = analyzePageContent({
    html: '<html><head><title>請稍候...</title></head><body>請稍候...</body></html>',
    bookmarkTitle: 'Mr.Onion牛排餐廳',
    originalUrl: 'http://www.cafeonion.com/about.asp',
    finalUrl: 'https://www.hugedomains.com/domain_profile.cfm?d=cafeonion.com',
  });
  assert.equal(huge.check_result, CHECK_RESULT.SOFT_404_PARKED);

  // 4. ww38.* parking -> SOFT_404_PARKED
  const ww38 = analyzePageContent({
    html: '<html><head><title>wefong.com</title></head><body>wefong.com has been informing visitors about topics such as...</body></html>',
    bookmarkTitle: '微風論壇',
    originalUrl: 'http://bbs.wefong.com/index.php',
    finalUrl: 'https://ww38.wefong.com/index.php',
  });
  assert.equal(ww38.check_result, CHECK_RESULT.SOFT_404_PARKED);

  // 5. Same-domain Chinese bookmark title vs English webpage title -> VALID
  const spinxo = analyzePageContent({
    html: '<html><head><title>Username Generator: 1000s of Free Ideas (2026) | SpinXO</title></head><body><p>Free username ideas.</p></body></html>',
    bookmarkTitle: '帳號產生器',
    originalUrl: 'http://www.spinxo.com/',
    finalUrl: 'https://www.spinxo.com/',
  });
  assert.equal(spinxo.check_result, CHECK_RESULT.VALID);

  // 6. Cursor authenticator.cursor.sh & Google brand family (withgoogle -> grow.google) -> VALID
  const cursorAuth = analyzePageContent({
    html: '<html><head><title>登入</title></head><body><p>以電子郵件繼續</p></body></html>',
    bookmarkTitle: 'Cursor - The AI Code Editor',
    originalUrl: 'https://www.cursor.com/cn/dashboard',
    finalUrl: 'https://authenticator.cursor.sh/?client_id=123',
  });
  assert.equal(cursorAuth.check_result, CHECK_RESULT.VALID);

  const growGoogle = analyzePageContent({
    html: '<html><head><title>學習合適的技能 - Grow with Google APAC</title></head><body><p>免費資源</p></body></html>',
    bookmarkTitle: '數位行銷基礎知識完整版',
    originalUrl: 'https://learndigital.withgoogle.com/digitalgarage-tw/course/digital-marketing',
    finalUrl: 'https://grow.google/intl/zh-TW_tw/',
  });
  assert.equal(growGoogle.check_result, CHECK_RESULT.VALID);

  // 7. Google 401 ServiceLogin helper recognizes auth URL
  assert.equal(isLoginOrAuthPage('https://accounts.google.com/ServiceLogin?continue=https://drive.google.com/'), true);

  // 8. Genuine DOMAIN_CHANGED still caught: wretch.cc -> tw.yahoo.com & gambling takeover
  const wretch = analyzePageContent({
    html: '<html><head><title>Yahoo</title><meta name="description" content="Yahoo奇摩提供即時新聞"></head><body><p>Yahoo奇摩首頁</p></body></html>',
    bookmarkTitle: '小公主Irene在地球的吃喝玩樂',
    originalUrl: 'http://www.wretch.cc/blog/irene521',
    finalUrl: 'https://tw.yahoo.com/',
  });
  assert.equal(wretch.check_result, CHECK_RESULT.DOMAIN_CHANGED);

  const gambling = analyzePageContent({
    html: '<html><head><title>東方命理 - 娛樂城</title></head><body><p>熱門遊戲</p></body></html>',
    bookmarkTitle: '好日子',
    originalUrl: 'http://mindcity.sina.com.tw/east/MC-lunar/search/index.shtml',
    finalUrl: 'https://mindcity.sina.com.tw/east/',
  });
  assert.equal(gambling.check_result, CHECK_RESULT.DOMAIN_CHANGED);
});

// 16. CSV round-trip export -> Excel edit -> import back (UTF-8 BOM, quotes, commas, multiline notes, EN headers)
await test('exportToCsvString and parseExportedBookmarksCsv support full round-trip editing', () => {
  const original = [
    {
      id: 'bm_77',
      source: 'chrome_bookmarks',
      original_url: 'https://claude.ai/new',
      final_url: 'https://claude.ai/new',
      folder_path: '書籤列 / Ai工具',
      category: 'AI 核心主力',
      tags: ['LLM', '寫程式'],
      bookmark_title: 'Claude "Sonnet", 常用',
      page_title: 'Claude',
      http_status: 200,
      check_result: CHECK_RESULT.VALID,
      is_valid: true,
      extracted_summary: 'Claude | Anthropic AI assistant, fast & smart.',
      wayback_fallback_url: null,
      notes: '第一行備註\n第二行備註, 含逗號',
      checked_at: '2026-12-08T03:00:00Z',
    },
  ];

  const csv = exportToCsvString(original);
  assert.ok(csv.startsWith('\uFEFF'));

  const parsed = parseExportedBookmarksCsv(csv);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, 'bm_77');
  assert.equal(parsed.items[0].category, 'AI 核心主力');
  assert.equal(parsed.items[0].category_locked, true);
  assert.equal(parsed.items[0].bookmark_title, 'Claude "Sonnet", 常用');
  assert.deepEqual(parsed.items[0].tags, ['LLM', '寫程式']);
  assert.equal(parsed.items[0].notes, '第一行備註\n第二行備註, 含逗號');
  assert.equal(parsed.items[0].check_result, CHECK_RESULT.VALID);
  assert.equal(parsed.items[0].is_valid, true);

  // Also test minimal English-header & Chinese-status hand-crafted CSV
  const customCsv = 'title,url,category,tags,notes,檢測狀態\nMy Tool,https://tool.example.com,效率工具,"工作, 常用",好用,網域停泊／待售';
  const parsedEn = parseExportedBookmarksCsv(customCsv);
  assert.equal(parsedEn.items.length, 1);
  assert.equal(parsedEn.items[0].bookmark_title, 'My Tool');
  assert.equal(parsedEn.items[0].original_url, 'https://tool.example.com');
  assert.equal(parsedEn.items[0].category, '效率工具');
  assert.deepEqual(parsedEn.items[0].tags, ['工作', '常用']);
  assert.equal(parsedEn.items[0].notes, '好用');
  assert.equal(parsedEn.items[0].check_result, CHECK_RESULT.SOFT_404_PARKED);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
