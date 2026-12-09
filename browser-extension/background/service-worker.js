import {
  CHECK_RESULT,
  DEFAULT_CLASSIFICATION_RULES,
  DEFAULT_SETTINGS,
  MAX_HTML_BYTES,
  MSG_TYPE,
} from '../lib/constants.js';
import {
  idbBulkPutBookmarks,
  idbClearBookmarks,
  idbDeleteBookmarks,
  idbGetAllBookmarks,
  idbPutBookmark,
  idbReplaceAllBookmarks,
} from '../lib/idb.js';
import { parseChromeBookmarkTree, parseBookmarksHtmlString } from '../lib/bookmark-parser.js';
import { classifyAllRecords, classifyBatchWithAI, classifyBookmark, suggestBookmarkTags } from '../lib/classifier.js';
import { isLoginOrAuthPage } from '../lib/content-analyzer.js';
import { isBrowserRestrictedUrl, isCertificateOrTlsError } from '../lib/network-diagnostics.js';
import {
  buildFolderPathMap,
  ensureChromeFolderPath,
  extractChromeFolders,
  isDescendantFolder,
  planBookmarkPlacements,
} from '../lib/chrome-bookmarks.js';
import { planBrowserBookmarkImport, reconcileBrowserBookmarks } from '../lib/chrome-bookmarks.js';
import { exportBrowserTree, replacementPlan, replaceBrowserBookmarks } from '../lib/browser-replacement.js';
import { createBookmarkId, normalizeRecordUid, planReportMerge } from '../lib/import-identity.js';
import { findPopupBookmarks, popupBookmarkUrl, popupUrlKey } from '../lib/popup-context.js';

let browserReplacementRunning = false;
let popupWriteRunning = false;
import {
  exportConfigToJsonString,
  parseAndValidateConfigJson,
  sanitizeClassificationRules,
  sanitizeSettings,
} from '../lib/config-io.js';
import {
  computeSummary,
  exportToCsvString,
  exportToJsonString,
  exportToMarkdownString,
  exportToNetscapeHtmlString,
  filterItems,
  parseExportedBookmarksCsv,
  parseExportedBookmarksJson,
} from '../lib/exporter.js';
import {
  clearJobMeta,
  loadClassificationRules,
  loadJobMeta,
  loadSettings,
  saveClassificationRules,
  saveJobMeta,
  saveSettings,
} from '../lib/storage.js';

const OFFSCREEN_PATH = 'offscreen/offscreen.html';
const DASHBOARD_PATH = 'dashboard.html';

let settings = { ...DEFAULT_SETTINGS };
let classificationRules = DEFAULT_CLASSIFICATION_RULES.map((r) => ({ ...r, keywords: [...r.keywords] }));
let jobMeta = createEmptyJobMeta();
let recordsMap = new Map(); // id -> full bookmark record (mirrored with IndexedDB)
let activeWorkers = 0;
let isLoopRunning = false;
let jobGeneration = 0;
let creatingOffscreenPromise = null;
let initialized = false;
let persistMetaTimer = null;

function createEmptyJobMeta() {
  return {
    status: 'idle', // idle | ready | running | paused | completed
    runLabel: '批次檢測',
    batchTotal: 0,
    batchCompleted: 0,
    sourceName: '',
    folderCount: 0,
    skippedCount: 0,
    duplicateCount: 0,
    queueIds: [],
    inFlightIds: [],
    timeoutRetryIds: [],
    wafQueueItems: [], // [{ id, lastHttpStatus }]
    activeUrls: [],
    startedAt: null,
    finishedAt: null,
  };
}

// ============================================================
// Toolbar Icon Click -> Open or Focus Full-Screen dashboard.html
// ============================================================
async function openOrFocusDashboard(focusRecordUid) {
  const dashboardUrl = chrome.runtime.getURL(DASHBOARD_PATH);
  const destination = focusRecordUid ? `${dashboardUrl}?focus=${encodeURIComponent(focusRecordUid)}` : dashboardUrl;
  const existingTabs = await chrome.tabs.query({ url: `${dashboardUrl}*` });
  if (existingTabs && existingTabs.length > 0) {
    const tab = existingTabs[0];
    await chrome.tabs.update(tab.id, { active: true, ...(focusRecordUid && tab.url !== destination ? { url: destination } : {}) });
    if (focusRecordUid && tab.url === destination) {
      chrome.runtime.sendMessage({ type: MSG_TYPE.OPEN_DASHBOARD, focusRecordUid, focusExisting: true }).catch(() => {});
    }
    if (tab.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  } else {
    await chrome.tabs.create({ url: destination });
  }
}

// ============================================================
// Initialization & Persistence (IndexedDB + chrome.storage.local)
// ============================================================
const allocatedBookmarkIds = new Set();

function allocateBookmarkId() {
  const id = createBookmarkId((candidate) => recordsMap.has(candidate) || allocatedBookmarkIds.has(candidate));
  allocatedBookmarkIds.add(id);
  return id;
}

function createInitialRecord(rawItem) {
  const initialCat = settings.mapFolderToInitialCategory
    ? classifyBookmark(rawItem, classificationRules, { mapFolderFallback: true })
    : '未分類';

  return {
    id: allocateBookmarkId(),
    record_uid: crypto.randomUUID(),
    source: rawItem.source || 'html_import',
    chrome_bookmark_id: rawItem.chrome_bookmark_id || null,
    original_url: rawItem.original_url,
    final_url: rawItem.original_url,
    folder_path: rawItem.folder_path || '未分類',
    category: initialCat,
    category_locked: false,
    tags: [],
    bookmark_title: rawItem.bookmark_title || rawItem.original_url,
    page_title: '',
    http_status: 0,
    check_result: CHECK_RESULT.UNCHECKED,
    is_valid: 'unknown',
    extracted_summary: '',
    wayback_fallback_url: null,
    notes: '',
    checked_at: null,
  };
}

let initialization;
async function ensureInitialized() {
  if (initialized) return;
  if (!initialization) initialization = initializeWorkspace().finally(() => { initialization = null; });
  await initialization;
}

async function initializeWorkspace() {
  if (initialized) return;
  settings = await loadSettings();
  classificationRules = await loadClassificationRules();
  const savedMeta = await loadJobMeta();
  const allRows = await idbGetAllBookmarks();

  recordsMap = new Map();
  const migrated = [];
  for (const row of allRows) {
    const recordUid = normalizeRecordUid(row.record_uid);
    const record = recordUid && recordUid === row.record_uid ? row : { ...row, record_uid: recordUid || crypto.randomUUID() };
    recordsMap.set(record.id, record);
    if (record !== row) migrated.push(record);
  }
  if (migrated.length) await idbBulkPutBookmarks(migrated);

  if (savedMeta) {
    jobMeta = { ...createEmptyJobMeta(), ...savedMeta };
    // Recover any in-flight IDs that were interrupted by SW reload/restart
    const recoveredInFlight = (jobMeta.inFlightIds || []).filter((id) => recordsMap.has(id));
    if (recoveredInFlight.length > 0) {
      const existingSet = new Set(jobMeta.queueIds || []);
      const toRestore = recoveredInFlight.filter((id) => !existingSet.has(id));
      jobMeta.queueIds = [...toRestore, ...(jobMeta.queueIds || [])];
      jobMeta.inFlightIds = [];
    }
    if (jobMeta.status === 'running') {
      jobMeta.status = 'paused';
      jobMeta.activeUrls = [];
    }
    // Filter out queue IDs that no longer exist in IndexedDB
    jobMeta.queueIds = (jobMeta.queueIds || []).filter((id) => recordsMap.has(id));
    jobMeta.timeoutRetryIds = (jobMeta.timeoutRetryIds || []).filter((id) => recordsMap.has(id));
    jobMeta.wafQueueItems = (jobMeta.wafQueueItems || []).filter((x) => recordsMap.has(x.id));
  } else {
    jobMeta = createEmptyJobMeta();
  }

  initialized = true;
}

function schedulePersistMeta(immediate = false) {
  if (immediate) {
    if (persistMetaTimer) {
      clearTimeout(persistMetaTimer);
      persistMetaTimer = null;
    }
    return saveJobMeta(jobMeta);
  }
  if (!persistMetaTimer) {
    persistMetaTimer = setTimeout(() => {
      persistMetaTimer = null;
      saveJobMeta(jobMeta).catch(() => {});
    }, 600);
  }
  return Promise.resolve();
}

function getAllRecordsArray() {
  return Array.from(recordsMap.values());
}

function buildSnapshot({ includeRecords = false } = {}) {
  const all = getAllRecordsArray();
  const summary = computeSummary(all);
  const snap = {
    settings,
    classificationRules,
    job: {
      status: jobMeta.status,
      runLabel: jobMeta.runLabel || '批次檢測',
      batchTotal: jobMeta.batchTotal || all.length,
      batchCompleted: jobMeta.batchCompleted || 0,
      sourceName: jobMeta.sourceName,
      folderCount: jobMeta.folderCount,
      skippedCount: jobMeta.skippedCount,
      duplicateCount: jobMeta.duplicateCount,
      totalCount: all.length,
      checkedCount: summary.checked,
      remainingPrimary: jobMeta.queueIds.length,
      remainingTimeoutRetry: jobMeta.timeoutRetryIds.length,
      remainingWaf: jobMeta.wafQueueItems.length,
      activeUrls: jobMeta.activeUrls,
      startedAt: jobMeta.startedAt,
      finishedAt: jobMeta.finishedAt,
    },
    summary,
  };
  if (includeRecords) {
    snap.records = all;
  }
  return snap;
}

function broadcastState(updatedRecord = null, refreshRecords = false) {
  chrome.runtime
    .sendMessage({
      type: MSG_TYPE.STATE_UPDATED,
      payload: {
        ...buildSnapshot({ includeRecords: false }),
        updatedRecord,
        refreshRecords,
      },
    })
    .catch(() => {});
}

function findPopupRecord(url, bookmarkId) {
  const key = popupUrlKey(url);
  const rows = getAllRecordsArray();
  return (bookmarkId && rows.find((row) => row.chrome_bookmark_id === bookmarkId && popupUrlKey(row.original_url) === key))
    || rows.find((row) => !row.chrome_bookmark_id && popupUrlKey(row.original_url) === key);
}

async function enqueueRechecks(ids) {
  const queued = new Set([...jobMeta.queueIds, ...(jobMeta.inFlightIds || [])]);
  const valid = [...new Set(ids)].filter((id) => recordsMap.has(id) && !recordsMap.get(id).skip_scan && !queued.has(id));
  if (!valid.length) return false;
  const active = jobMeta.status === 'running' || jobMeta.status === 'paused';
  jobMeta.queueIds.push(...valid);
  jobMeta.runLabel = '重新檢測';
  jobMeta.batchTotal = (active ? jobMeta.batchTotal || 0 : 0) + valid.length;
  if (!active) jobMeta.batchCompleted = 0;
  jobMeta.status = 'running';
  jobMeta.finishedAt = null;
  await schedulePersistMeta(true);
  broadcastState();
  runSchedulerLoop();
  return true;
}

async function removeWorkspaceRecords(ids) {
  const idSet = new Set(ids);
  let deleted = 0;
  for (const id of idSet) if (recordsMap.delete(id)) deleted++;
  jobMeta.queueIds = jobMeta.queueIds.filter((id) => !idSet.has(id));
  jobMeta.inFlightIds = (jobMeta.inFlightIds || []).filter((id) => !idSet.has(id));
  jobMeta.timeoutRetryIds = jobMeta.timeoutRetryIds.filter((id) => !idSet.has(id));
  jobMeta.wafQueueItems = jobMeta.wafQueueItems.filter((item) => !idSet.has(item.id));
  await Promise.all([idbDeleteBookmarks([...idSet]), schedulePersistMeta(true)]);
  return deleted;
}

// ============================================================
// Offscreen Document Management (Headless DOMParser)
// ============================================================
async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) return;
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['DOM_PARSER'],
    justification: 'Parse bookmarks.html and fetched webpage HTML using native DOMParser.',
  });

  try {
    await creatingOffscreenPromise;
  } catch (err) {
    if (!String(err?.message || '').includes('single offscreen')) {
      throw err;
    }
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function callOffscreen(type, payload) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type,
    payload,
  });
  if (!response?.ok) {
    throw new Error(response?.error || 'Offscreen processing failed');
  }
  return response.data;
}

// ============================================================
// HTML Fetching (First 50KB + Charset Detection)
// ============================================================
function detectCharsetFromContentType(contentType) {
  if (!contentType) return null;
  const m = contentType.match(/charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i);
  return m ? m[1].trim() : null;
}

function detectCharsetFromHtmlSnippet(text) {
  const m = text.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i);
  return m ? m[1].trim() : null;
}

function decodeHtmlBytes(bytes, contentType) {
  const headerCharset = detectCharsetFromContentType(contentType);
  if (headerCharset) {
    try {
      return new TextDecoder(headerCharset, { fatal: false }).decode(bytes);
    } catch {
      // Fallback
    }
  }
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const metaCharset = detectCharsetFromHtmlSnippet(utf8Text.slice(0, 2048));
  if (metaCharset && !/^utf-?8$/i.test(metaCharset)) {
    try {
      return new TextDecoder(metaCharset, { fatal: false }).decode(bytes);
    } catch {
      // Stick with UTF-8
    }
  }
  return utf8Text;
}

async function readResponseUpToBytes(response, maxBytes = MAX_HTML_BYTES) {
  if (!response.body || !response.body.getReader) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        total += slice.byteLength;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decodeHtmlBytes(merged, response.headers.get('content-type') || '');
}

async function fetchWithTimeout(url, timeoutMs, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      credentials: 'omit',
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// Wayback Machine Fallback
// ============================================================
async function tryWaybackFallback(item) {
  if (!settings.enableWayback) return { waybackUrl: null, summary: '', pageTitle: '' };

  try {
    const apiUrl = `https://archive.org/wayback/available?url=${encodeURIComponent(item.original_url)}`;
    const resp = await fetchWithTimeout(apiUrl, 6000);
    if (!resp.ok) return { waybackUrl: null, summary: '', pageTitle: '' };
    const json = await resp.json();
    const closest = json?.archived_snapshots?.closest;
    if (!closest?.available || !closest?.url) {
      return { waybackUrl: null, summary: '', pageTitle: '' };
    }

    const waybackUrl = closest.url.replace(/^http:\/\//i, 'https://');
    let summary = '';
    let pageTitle = '';

    if (settings.fetchWaybackSummary) {
      try {
        const snapResp = await fetchWithTimeout(waybackUrl, Math.max(8000, settings.timeoutSeconds * 1000));
        if (snapResp.ok) {
          const html = await readResponseUpToBytes(snapResp, MAX_HTML_BYTES);
          const analyzed = await callOffscreen(MSG_TYPE.OFFSCREEN_ANALYZE_HTML, {
            html,
            bookmarkTitle: item.bookmark_title,
            originalUrl: item.original_url,
            finalUrl: waybackUrl,
          });
          summary = analyzed.extracted_summary || '';
          pageTitle = analyzed.detected_title || '';
        }
      } catch {
        // Keep waybackUrl
      }
    }

    return { waybackUrl, summary, pageTitle };
  } catch {
    return { waybackUrl: null, summary: '', pageTitle: '' };
  }
}

// ============================================================
// WAF Background Tab Render Fallback
// ============================================================
async function checkViaBackgroundTab(record, lastHttpStatus) {
  let tabId = null;
  const timeoutMs = Math.max(10000, settings.timeoutSeconds * 1000 + 3000);

  try {
    const tab = await chrome.tabs.create({ url: record.original_url, active: false });
    tabId = tab.id;

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        clearTimeout(timer);
        resolve();
      };
      const onUpdated = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
          setTimeout(finish, 2200);
        }
      };
      const timer = setTimeout(finish, timeoutMs);
      chrome.tabs.onUpdated.addListener(onUpdated);
    });

    const updatedTab = await chrome.tabs.get(tabId);
    const finalUrl = updatedTab?.url || record.original_url;
    if (isBrowserRestrictedUrl(finalUrl) || /^(chrome|edge|about):/i.test(finalUrl)) {
      return null;
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        html: document.documentElement?.outerHTML?.slice(0, 51200) || '',
        title: document.title || '',
        url: location.href,
      }),
    });

    const pageData = injected?.[0]?.result;
    if (!pageData?.html) return null;

    const analysis = await callOffscreen(MSG_TYPE.OFFSCREEN_ANALYZE_HTML, {
      html: pageData.html,
      bookmarkTitle: record.bookmark_title,
      originalUrl: record.original_url,
      finalUrl: pageData.url || finalUrl,
    });

    return {
      final_url: pageData.url || finalUrl,
      page_title: analysis.detected_title || pageData.title || '',
      http_status: analysis.check_result === CHECK_RESULT.BLOCKED_WAF ? (lastHttpStatus || 403) : 200,
      check_result: analysis.check_result,
      is_valid: analysis.is_valid,
      extracted_summary: analysis.extracted_summary || '',
      wayback_fallback_url: null,
      checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    };
  } catch {
    return null;
  } finally {
    if (tabId !== null) {
      chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

// ============================================================
// Core Single Bookmark Check
// ============================================================
async function checkSingleBookmark(record, { isTimeoutRetry = false } = {}) {
  const timeoutMs = (settings.timeoutSeconds || 8) * 1000;
  const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  // Avoid triggering unavoidable Chrome Web Store CORS errors
  if (isBrowserRestrictedUrl(record.original_url)) {
    return {
      action: 'finalize',
      patch: {
        final_url: record.original_url,
        http_status: 0,
        check_result: CHECK_RESULT.BLOCKED_WAF,
        is_valid: 'unknown',
        extracted_summary: '瀏覽器限制擴充功能在背景檢查商店頁面。請直接開啟；開發者頁面可能需要先登入或重新驗證身分。',
        wayback_fallback_url: null,
        checked_at: nowIso(),
      },
    };
  }

  try {
    const response = await fetchWithTimeout(record.original_url, timeoutMs);
    const status = response.status;
    const finalUrl = response.url || record.original_url;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (status === 404 || status === 410) {
      const wb = await tryWaybackFallback(record);
      return {
        action: 'finalize',
        patch: {
          final_url: finalUrl,
          page_title: wb.pageTitle,
          http_status: status,
          check_result: CHECK_RESULT.DEAD_404,
          is_valid: false,
          extracted_summary: wb.summary,
          wayback_fallback_url: wb.waybackUrl,
          checked_at: nowIso(),
        },
      };
    }

    // 401 on login/SSO pages (e.g. Google Drive / Sites / AI Studio -> accounts.google.com/ServiceLogin) means the service is ALIVE
    if (status === 401 && isLoginOrAuthPage(finalUrl, '')) {
      return {
        action: 'finalize',
        patch: {
          final_url: finalUrl,
          page_title: record.bookmark_title,
          http_status: status,
          check_result: CHECK_RESULT.VALID,
          is_valid: true,
          extracted_summary: `${record.bookmark_title} | 網站正常運作中（需登入帳號驗證，HTTP 401）`.slice(0, 300),
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    // 403 / 429 / 499 / 503 -> WAF / anti-bot / rate limit
    if (status === 403 || status === 429 || status === 499 || status === 503 || status === 401 || status === 451) {
      if (settings.enableWafTabFallback && (status === 403 || status === 429 || status === 499 || status === 503)) {
        return { action: 'enqueue_waf', id: record.id, lastHttpStatus: status };
      }
      return {
        action: 'finalize',
        patch: {
          final_url: finalUrl,
          http_status: status,
          check_result: CHECK_RESULT.BLOCKED_WAF,
          is_valid: 'unknown',
          extracted_summary: '',
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    // Unfollowed 3xx (e.g. 307 anti-bot redirect) -> try WAF background tab or mark unknown
    if (status >= 300 && status < 400) {
      if (settings.enableWafTabFallback) {
        return { action: 'enqueue_waf', id: record.id, lastHttpStatus: status };
      }
      return {
        action: 'finalize',
        patch: {
          final_url: finalUrl,
          http_status: status,
          check_result: CHECK_RESULT.BLOCKED_WAF,
          is_valid: 'unknown',
          extracted_summary: '',
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    if (status >= 200 && status < 300) {
      const isTextOrHtml =
        !contentType ||
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml') ||
        contentType.includes('text/plain') ||
        contentType.includes('xml');

      if (!isTextOrHtml) {
        try {
          await response.body?.cancel();
        } catch {
          // ignore
        }
        return {
          action: 'finalize',
          patch: {
            final_url: finalUrl,
            page_title: record.bookmark_title,
            http_status: status,
            check_result: CHECK_RESULT.VALID,
            is_valid: true,
            extracted_summary: `${record.bookmark_title} | 檔案資源 (${contentType.split(';')[0]})`.slice(0, 300),
            wayback_fallback_url: null,
            checked_at: nowIso(),
          },
        };
      }

      const htmlSnippet = await readResponseUpToBytes(response, MAX_HTML_BYTES);
      const analysis = await callOffscreen(MSG_TYPE.OFFSCREEN_ANALYZE_HTML, {
        html: htmlSnippet,
        bookmarkTitle: record.bookmark_title,
        originalUrl: record.original_url,
        finalUrl,
      });

      if (analysis.check_result === CHECK_RESULT.BLOCKED_WAF && settings.enableWafTabFallback) {
        return { action: 'enqueue_waf', id: record.id, lastHttpStatus: status };
      }

      return {
        action: 'finalize',
        patch: {
          final_url: finalUrl,
          page_title: analysis.detected_title || '',
          http_status: status,
          check_result: analysis.check_result,
          is_valid: analysis.is_valid,
          extracted_summary: analysis.extracted_summary || '',
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    const wb = await tryWaybackFallback(record);
    return {
      action: 'finalize',
      patch: {
        final_url: finalUrl,
        page_title: wb.pageTitle,
        http_status: status,
        check_result: status >= 400 && status < 500 ? CHECK_RESULT.DEAD_404 : CHECK_RESULT.DEAD_UNREACHABLE,
        is_valid: false,
        extracted_summary: wb.summary,
        wayback_fallback_url: wb.waybackUrl,
        checked_at: nowIso(),
      },
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
    if (isAbort) {
      if (settings.enableTimeoutRetry && !isTimeoutRetry) {
        return { action: 'enqueue_timeout_retry', id: record.id };
      }
      return {
        action: 'finalize',
        patch: {
          final_url: record.original_url,
          http_status: 0,
          check_result: CHECK_RESULT.TIMEOUT,
          is_valid: false,
          extracted_summary: '',
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    if (isCertificateOrTlsError(err)) {
      return {
        action: 'finalize',
        patch: {
          final_url: record.original_url,
          http_status: 0,
          check_result: CHECK_RESULT.SSL_ERROR,
          is_valid: false,
          extracted_summary: '',
          wayback_fallback_url: null,
          checked_at: nowIso(),
        },
      };
    }

    const wb = await tryWaybackFallback(record);
    return {
      action: 'finalize',
      patch: {
        final_url: record.original_url,
        page_title: wb.pageTitle,
        http_status: 0,
        check_result: CHECK_RESULT.DEAD_UNREACHABLE,
        is_valid: false,
        extracted_summary: wb.summary,
        wayback_fallback_url: wb.waybackUrl,
        checked_at: nowIso(),
      },
    };
  }
}

// ============================================================
// Commit Scan Patch to IndexedDB & Scheduler Loop
// ============================================================
async function commitScanResult(id, patch) {
  const existing = recordsMap.get(id);
  if (!existing || existing.skip_scan) return;

  const merged = { ...existing, ...patch };
  if (settings.autoClassifyOnScan && merged.check_result === CHECK_RESULT.VALID &&
      existing.check_result !== CHECK_RESULT.VALID && !existing.tags?.length) {
    merged.tags = suggestBookmarkTags(merged);
  }
  if (settings.autoClassifyOnScan && !existing.category_locked) {
    merged.category = classifyBookmark(merged, classificationRules, {
      mapFolderFallback: settings.mapFolderToInitialCategory,
    });
  }

  recordsMap.set(id, merged);
  await idbPutBookmark(merged);
  if (jobMeta.status === 'running' || jobMeta.batchTotal > 0) {
    jobMeta.batchCompleted = Math.min(
      Math.max(jobMeta.batchTotal, jobMeta.batchCompleted + 1),
      (jobMeta.batchCompleted || 0) + 1
    );
  }
  schedulePersistMeta(false);
  broadcastState(merged);
}

function addActiveUrl(url) {
  if (!jobMeta.activeUrls.includes(url)) {
    jobMeta.activeUrls.push(url);
  }
}

function removeActiveUrl(url) {
  jobMeta.activeUrls = jobMeta.activeUrls.filter((u) => u !== url);
}

async function runSchedulerLoop() {
  if (isLoopRunning) return;
  isLoopRunning = true;

  try {
    while (jobMeta.status === 'running') {
      const concurrency = Math.max(1, Math.min(10, Number(settings.concurrency) || 4));

      if (jobMeta.queueIds.length > 0 || jobMeta.timeoutRetryIds.length > 0) {
        if (activeWorkers < concurrency) {
          const isTimeoutRetry = jobMeta.queueIds.length === 0;
          const nextId = isTimeoutRetry ? jobMeta.timeoutRetryIds.shift() : jobMeta.queueIds.shift();
          const record = recordsMap.get(nextId);
          if (!record || record.skip_scan) continue;

          activeWorkers++;
          const currentGen = jobGeneration;
          if (!jobMeta.inFlightIds.includes(nextId)) {
            jobMeta.inFlightIds.push(nextId);
          }
          addActiveUrl(record.original_url);
          schedulePersistMeta(false);
          broadcastState();

          checkSingleBookmark(record, { isTimeoutRetry })
            .then(async (outcome) => {
              if (currentGen !== jobGeneration) return;
              if (outcome.action === 'finalize') {
                await commitScanResult(nextId, outcome.patch);
              } else if (outcome.action === 'enqueue_timeout_retry') {
                jobMeta.timeoutRetryIds.push(nextId);
                schedulePersistMeta(false);
              } else if (outcome.action === 'enqueue_waf') {
                jobMeta.wafQueueItems.push({ id: nextId, lastHttpStatus: outcome.lastHttpStatus });
                schedulePersistMeta(false);
              }
            })
            .catch(async () => {
              if (currentGen !== jobGeneration) return;
              await commitScanResult(nextId, {
                final_url: record.original_url,
                http_status: 0,
                check_result: CHECK_RESULT.DEAD_UNREACHABLE,
                is_valid: false,
                extracted_summary: '',
                wayback_fallback_url: null,
                checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
              });
            })
            .finally(() => {
              activeWorkers--;
              if (currentGen === jobGeneration) {
                jobMeta.inFlightIds = jobMeta.inFlightIds.filter((id) => id !== nextId);
                removeActiveUrl(record.original_url);
                schedulePersistMeta(false);
                broadcastState();
              }
            });

          continue;
        }
        await new Promise((r) => setTimeout(r, 120));
        continue;
      }

      if (activeWorkers > 0) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }

      if (jobMeta.wafQueueItems.length > 0) {
        const wafEntry = jobMeta.wafQueueItems.shift();
        const record = recordsMap.get(wafEntry.id);
        if (!record || record.skip_scan) continue;

        const currentGen = jobGeneration;
        if (!jobMeta.inFlightIds.includes(record.id)) {
          jobMeta.inFlightIds.push(record.id);
        }
        addActiveUrl(`[WAF分頁補抓] ${record.original_url}`);
        schedulePersistMeta(false);
        broadcastState();

        const tabPatch = await checkViaBackgroundTab(record, wafEntry.lastHttpStatus);
        if (currentGen !== jobGeneration) continue;
        jobMeta.inFlightIds = jobMeta.inFlightIds.filter((id) => id !== record.id);
        removeActiveUrl(`[WAF分頁補抓] ${record.original_url}`);

        if (tabPatch) {
          await commitScanResult(record.id, tabPatch);
        } else {
          await commitScanResult(record.id, {
            final_url: record.original_url,
            http_status: wafEntry.lastHttpStatus || 403,
            check_result: CHECK_RESULT.BLOCKED_WAF,
            is_valid: 'unknown',
            extracted_summary: '',
            wayback_fallback_url: null,
            checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          });
        }
        continue;
      }

      // Final safeguard: during full scan, ensure zero UNCHECKED records were orphaned
      if (jobMeta.runLabel === '批次檢測') {
        const orphanedUnchecked = getAllRecordsArray()
          .filter((r) => !r.skip_scan && r.check_result === CHECK_RESULT.UNCHECKED)
          .map((r) => r.id);
        if (orphanedUnchecked.length > 0) {
          jobMeta.queueIds.push(...orphanedUnchecked);
          await schedulePersistMeta(true);
          continue;
        }
      }

      jobMeta.status = 'completed';
      jobMeta.finishedAt = new Date().toISOString();
      jobMeta.activeUrls = [];
      jobMeta.inFlightIds = [];
      await schedulePersistMeta(true);
      broadcastState();
      break;
    }
  } finally {
    isLoopRunning = false;
    if (jobMeta.status === 'paused') {
      await schedulePersistMeta(true);
      broadcastState();
    }
  }
}

// ============================================================
// Message Router (Dashboard <-> Background Service Worker)
// ============================================================
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === 'offscreen' || message.focusExisting) return false;

  const popupWrite = [MSG_TYPE.SAVE_POPUP_BOOKMARK, MSG_TYPE.REMOVE_POPUP_BOOKMARK].includes(message.type);
  if (popupWrite && popupWriteRunning) {
    sendResponse({ ok: false, error: '正在儲存書籤，請稍後再試' });
    return false;
  }
  if (popupWrite) popupWriteRunning = true;
  (async () => {
    if (message.type === MSG_TYPE.OPEN_DASHBOARD) {
      await openOrFocusDashboard(message.payload?.focusRecordUid);
      sendResponse({ ok: true });
      return;
    }
    await ensureInitialized();
    if (browserReplacementRunning && message.type !== MSG_TYPE.GET_DASHBOARD_STATE &&
        message.type !== MSG_TYPE.GET_CHROME_FOLDERS && message.type !== MSG_TYPE.EXPORT_DATA) {
      sendResponse({ ok: false, error: '正在全量替換瀏覽器書籤，請等候完成' });
      return;
    }

    switch (message.type) {
      case MSG_TYPE.GET_POPUP_CONTEXT: {
        const { url, title = '', chromeBookmarkId } = message.payload || {};
        if (!popupBookmarkUrl(url)) throw new Error('此頁面無法加入書籤');
        const [tree, { popupLastFolderId }] = await Promise.all([
          chrome.bookmarks.getTree(), chrome.storage.local.get('popupLastFolderId'),
        ]);
        const chromeBookmarks = findPopupBookmarks(tree, url);
        const rows = getAllRecordsArray();
        const linkedIds = new Set(rows.map(({ chrome_bookmark_id }) => chrome_bookmark_id));
        const selected = chromeBookmarks.find(({ id }) => id === chromeBookmarkId)
          || chromeBookmarks.find(({ id }) => linkedIds.has(id))
          || chromeBookmarks[0];
        const workspaceRecord = findPopupRecord(url, selected?.id) || null;
        const input = { original_url: url, bookmark_title: title };
        const categories = [...new Set([...classificationRules.map(({ name }) => name), ...rows.map(({ category }) => category)].filter(Boolean))];
        const tags = new Map();
        for (const row of rows) for (const tag of row.tags || []) tags.set(tag, (tags.get(tag) || 0) + 1);
        const allTags = [...tags].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([tag]) => tag);
        sendResponse({ ok: true, data: {
          isBookmarked: Boolean(selected), chromeBookmarks, selectedId: selected?.id || '',
          workspaceRecord, folders: extractChromeFolders(tree), categories, allTags,
          checking: Boolean(workspaceRecord && [...jobMeta.queueIds, ...(jobMeta.inFlightIds || []), ...jobMeta.timeoutRetryIds]
            .includes(workspaceRecord.id) && jobMeta.status === 'running'),
          suggestedCategory: classifyBookmark(input, classificationRules), suggestedTags: suggestBookmarkTags(input),
          lastFolderId: popupLastFolderId,
        } });
        return;
      }

      case MSG_TYPE.SAVE_POPUP_BOOKMARK: {
        const { chromeBookmarkId, title, url, targetFolderId, category, tags, notes, runCheckAfterSave } = message.payload || {};
        const href = popupBookmarkUrl(url);
        if (!href || !title?.trim() || !targetFolderId) throw new Error('請輸入書籤標題並選擇資料夾');
        const tree = await chrome.bookmarks.getTree();
        const target = extractChromeFolders(tree).find(({ id }) => id === targetFolderId);
        if (!target) throw new Error('找不到指定的資料夾');
        const matches = findPopupBookmarks(tree, href);
        const stored = chromeBookmarkId ? matches.find(({ id }) => id === chromeBookmarkId) : null;
        if (chromeBookmarkId && !stored) throw new Error('書籤已變更，請重新開啟快取視窗');
        if (!stored && matches.length) throw new Error('此頁面已加入書籤，請重新開啟快取視窗');
        const existing = findPopupRecord(href, stored?.id);
        let bookmark = stored;
        let record;
        try {
          if (stored) {
            if (stored.title !== title.trim()) await chrome.bookmarks.update(stored.id, { title: title.trim() });
            if (stored.parentId !== target.id) await chrome.bookmarks.move(stored.id, { parentId: target.id });
          } else {
            bookmark = await chrome.bookmarks.create({ parentId: target.id, title: title.trim(), url: href });
          }
          record = {
            ...(existing || createInitialRecord({ original_url: bookmark.url })),
            source: 'chrome_bookmarks', chrome_bookmark_id: bookmark.id, folder_path: target.path,
            bookmark_title: title.trim(),
            category: category === undefined ? existing?.category || '未分類' : String(category || '').trim() || '未分類',
            category_locked: category === undefined ? existing?.category_locked || false : true,
            tags: [...new Set((Array.isArray(tags) ? tags : []).filter((tag) => typeof tag === 'string').flatMap((tag) => tag.split(/[,，]/)).map((tag) => tag.trim()).filter(Boolean))],
            notes: String(notes || ''),
          };
          await idbPutBookmark(record);
          recordsMap.set(record.id, record);
        } catch (error) {
          if (stored) {
            await chrome.bookmarks.update(stored.id, { title: stored.title }).catch(() => {});
            if (stored.parentId !== target.id) await chrome.bookmarks.move(stored.id, { parentId: stored.parentId, index: stored.index }).catch(() => {});
          } else if (bookmark) {
            await chrome.bookmarks.remove(bookmark.id).catch(() => {});
          }
          throw error;
        }
        await chrome.storage.local.set({ popupLastFolderId: target.id }).catch(() => {});
        const checking = Boolean(runCheckAfterSave && await enqueueRechecks([record.id]).catch(() => false));
        broadcastState(recordsMap.get(record.id), true);
        sendResponse({ ok: true, data: { record: recordsMap.get(record.id), bookmarkId: bookmark.id, checking } });
        return;
      }

      case MSG_TYPE.REMOVE_POPUP_BOOKMARK: {
        const { url, chromeBookmarkId, removeBrowser } = message.payload || {};
        if (!popupBookmarkUrl(url)) throw new Error('找不到要移除的書籤');
        const record = findPopupRecord(url, chromeBookmarkId);
        if (removeBrowser) {
          const [bookmark] = await chrome.bookmarks.get(chromeBookmarkId);
          if (!bookmark?.url || popupUrlKey(bookmark.url) !== popupUrlKey(url)) throw new Error('瀏覽器書籤已變更');
          await chrome.bookmarks.remove(bookmark.id);
        }
        if (record) await removeWorkspaceRecords([record.id]);
        broadcastState(null, true);
        sendResponse({ ok: true });
        return;
      }

      case MSG_TYPE.GET_DASHBOARD_STATE: {
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: true }) });
        return;
      }

      case MSG_TYPE.SAVE_SETTINGS: {
        settings = await saveSettings(message.payload || {});
        broadcastState();
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: false }) });
        return;
      }

      case MSG_TYPE.IMPORT_BOOKMARKS_HTML: {
        if (jobMeta.status === 'running' || jobMeta.inFlightIds?.length) {
          sendResponse({ ok: false, error: '請先暫停檢測並等候目前請求結束，再匯入書籤' });
          return;
        }
        const { html, fileName, mergeMode = 'replace' } = message.payload || {};
        if (!html) {
          sendResponse({ ok: false, error: '檔案內容為空' });
          return;
        }

        let parsed;
        try {
          parsed = await callOffscreen(MSG_TYPE.OFFSCREEN_PARSE_BOOKMARKS, {
            html,
            deduplicateUrls: settings.deduplicateUrls,
          });
        } catch {
          parsed = parseBookmarksHtmlString(html);
          parsed.skippedCount = 0;
          parsed.duplicateCount = 0;
        }

        const newRecords = parsed.items.map(createInitialRecord);

        if (!newRecords.length) {
          sendResponse({ ok: false, error: 'HTML 中沒有可匯入的書籤，請確認檔案是瀏覽器匯出的書籤' });
          return;
        }
        if (mergeMode === 'replace') {
          jobGeneration++;
          recordsMap = new Map(newRecords.map((r) => [r.id, r]));
          await idbReplaceAllBookmarks(newRecords);
          jobMeta = {
            ...createEmptyJobMeta(),
            status: newRecords.length > 0 ? 'ready' : 'idle',
            sourceName: fileName || 'bookmarks.html',
            folderCount: parsed.folderCount,
            skippedCount: parsed.skippedCount || 0,
            duplicateCount: parsed.duplicateCount || 0,
            queueIds: newRecords.map((r) => r.id),
          };
        } else {
          for (const r of newRecords) recordsMap.set(r.id, r);
          await idbBulkPutBookmarks(newRecords);
          jobMeta.queueIds.push(...newRecords.map((r) => r.id));
          jobMeta.sourceName = jobMeta.sourceName ? `${jobMeta.sourceName} + ${fileName}` : fileName;
          if (jobMeta.status === 'idle' || jobMeta.status === 'completed') {
            jobMeta.status = newRecords.length > 0 ? 'ready' : jobMeta.status;
          }
        }

        await schedulePersistMeta(true);
        broadcastState();
        sendResponse({ ok: true, data: { ...buildSnapshot({ includeRecords: true }), importedCount: newRecords.length } });
        return;
      }

      case MSG_TYPE.IMPORT_BROWSER_BOOKMARKS: {
        if (jobMeta.status === 'running' || jobMeta.inFlightIds?.length) {
          sendResponse({ ok: false, error: '請先暫停檢測並等候目前請求結束，再匯入書籤' });
          return;
        }
        const { mergeMode = 'replace' } = message.payload || {};
        const tree = await chrome.bookmarks.getTree();
        const parsed = parseChromeBookmarkTree(tree, {
          deduplicateUrls: mergeMode !== 'sync' && settings.deduplicateUrls,
        });

        const newRecords = parsed.items.map(createInitialRecord);

        if (!newRecords.length && recordsMap.size) {
          sendResponse({ ok: false, error: '瀏覽器沒有可匯入的書籤，已保留工作台資料' });
          return;
        }
        let addedCount = newRecords.length;
        let duplicateCount = 0;
        let removedCount = 0;
        if (mergeMode === 'sync') {
          const { records, additions, removedCount: removed } = reconcileBrowserBookmarks(getAllRecordsArray(), newRecords);
          await idbReplaceAllBookmarks(records);
          recordsMap = new Map(records.map((record) => [record.id, record]));
          jobGeneration++;
          const pending = records.filter((record) => !record.skip_scan && record.check_result === CHECK_RESULT.UNCHECKED);
          jobMeta = {
            ...createEmptyJobMeta(),
            status: pending.length ? 'ready' : records.length ? 'completed' : 'idle',
            sourceName: '當前瀏覽器書籤 (Chrome Bookmarks)',
            folderCount: parsed.folderCount,
            skippedCount: parsed.skippedCount,
            queueIds: pending.map(({ id }) => id),
          };
          addedCount = additions.length;
          removedCount = removed;
        } else if (mergeMode === 'replace') {
          jobGeneration++;
          recordsMap = new Map(newRecords.map((r) => [r.id, r]));
          await idbReplaceAllBookmarks(newRecords);
          jobMeta = {
            ...createEmptyJobMeta(),
            status: newRecords.length > 0 ? 'ready' : 'idle',
            sourceName: '當前瀏覽器書籤 (Chrome Bookmarks)',
            folderCount: parsed.folderCount,
            skippedCount: parsed.skippedCount,
            duplicateCount: parsed.duplicateCount,
            queueIds: newRecords.map((r) => r.id),
          };
        } else {
          const { additions, duplicateIds } = planBrowserBookmarkImport(getAllRecordsArray(), newRecords);
          addedCount = additions.length;
          duplicateCount = duplicateIds.size;
          if (duplicateCount) {
            const kept = getAllRecordsArray().filter(({ id }) => !duplicateIds.has(id));
            await idbReplaceAllBookmarks([...kept, ...additions]);
            for (const id of duplicateIds) recordsMap.delete(id);
            jobMeta.queueIds = jobMeta.queueIds.filter((id) => !duplicateIds.has(id));
            jobMeta.timeoutRetryIds = jobMeta.timeoutRetryIds.filter((id) => !duplicateIds.has(id));
            jobMeta.wafQueueItems = jobMeta.wafQueueItems.filter(({ id }) => !duplicateIds.has(id));
          } else {
            await idbBulkPutBookmarks(additions);
          }
          for (const record of additions) recordsMap.set(record.id, record);
          jobMeta.queueIds.push(...additions.map(({ id }) => id));
          if (jobMeta.status === 'idle' || jobMeta.status === 'completed') {
            jobMeta.status = additions.length > 0 ? 'ready' : jobMeta.status;
          }
        }

        await schedulePersistMeta(true);
        broadcastState();
        sendResponse({ ok: true, data: { ...buildSnapshot({ includeRecords: true }),
          importedCount: addedCount, readCount: newRecords.length + parsed.skippedCount + parsed.duplicateCount,
          ignoredCount: parsed.skippedCount + parsed.duplicateCount,
          alreadyPresentCount: newRecords.length - addedCount, mergedDuplicateCount: duplicateCount, removedCount } });
        return;
      }

      case MSG_TYPE.START_SCAN:
      case MSG_TYPE.RESUME_SCAN: {
        // If queues are empty, automatically enqueue any UNCHECKED items
        if (
          jobMeta.queueIds.length === 0 &&
          jobMeta.timeoutRetryIds.length === 0 &&
          jobMeta.wafQueueItems.length === 0
        ) {
          const unchecked = getAllRecordsArray()
            .filter((r) => !r.skip_scan && r.check_result === CHECK_RESULT.UNCHECKED)
            .map((r) => r.id);
          if (unchecked.length === 0) {
            sendResponse({ ok: false, error: '目前沒有待檢測的書籤' });
            return;
          }
          jobMeta.queueIds.push(...unchecked);
        }

        const wasRunningOrPaused = jobMeta.status === 'running' || jobMeta.status === 'paused';
        if (!wasRunningOrPaused) {
          jobMeta.runLabel = '批次檢測';
          jobMeta.batchTotal = jobMeta.queueIds.length + jobMeta.timeoutRetryIds.length + jobMeta.wafQueueItems.length;
          jobMeta.batchCompleted = 0;
        }
        jobMeta.status = 'running';
        if (!jobMeta.startedAt) jobMeta.startedAt = new Date().toISOString();
        jobMeta.finishedAt = null;
        await schedulePersistMeta(true);
        broadcastState();
        runSchedulerLoop();
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: false }) });
        return;
      }

      case MSG_TYPE.PAUSE_SCAN: {
        if (jobMeta.status === 'running') {
          jobMeta.status = 'paused';
          await schedulePersistMeta(true);
          broadcastState();
        }
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: false }) });
        return;
      }

      case MSG_TYPE.RETRY_TIMEOUTS: {
        const existingQueued = new Set(jobMeta.queueIds);
        const timeoutIds = getAllRecordsArray()
          .filter((r) => r.check_result === CHECK_RESULT.TIMEOUT && !existingQueued.has(r.id))
          .map((r) => r.id);
        if (timeoutIds.length === 0) {
          sendResponse({ ok: false, error: '目前沒有逾時 (TIMEOUT) 的書籤需要重試' });
          return;
        }
        const alreadyActive = jobMeta.status === 'running' || jobMeta.status === 'paused';
        jobMeta.queueIds.push(...timeoutIds);
        jobMeta.runLabel = '逾時項目重試';
        if (alreadyActive) {
          jobMeta.batchTotal = (jobMeta.batchTotal || 0) + timeoutIds.length;
        } else {
          jobMeta.batchTotal = timeoutIds.length;
          jobMeta.batchCompleted = 0;
        }
        jobMeta.status = 'running';
        jobMeta.finishedAt = null;
        await schedulePersistMeta(true);
        broadcastState();
        runSchedulerLoop();
        sendResponse({ ok: true, data: { count: timeoutIds.length, ...buildSnapshot({ includeRecords: false }) } });
        return;
      }

      case MSG_TYPE.RESET_ALL_DATA: {
        if (jobMeta.status === 'running' || jobMeta.inFlightIds?.length) {
          sendResponse({ ok: false, error: '請先暫停檢測並等候目前請求結束，再清空工作台' });
          return;
        }
        jobGeneration++;
        recordsMap.clear();
        jobMeta = createEmptyJobMeta();
        await Promise.all([idbClearBookmarks(), clearJobMeta()]);
        broadcastState();
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: true }) });
        return;
      }

      // ---- Bookmark Catalog & Organizer Operations ----
      case MSG_TYPE.UPDATE_RECORD: {
        const { id, patch, syncToChrome = true } = message.payload || {};
        const prev = recordsMap.get(id);
        if (!prev) {
          sendResponse({ ok: false, error: '找不到指定的書籤紀錄' });
          return;
        }
        const nextTitle = patch.bookmark_title !== undefined ? String(patch.bookmark_title).trim() : prev.bookmark_title;
        const nextUrl = patch.original_url !== undefined ? String(patch.original_url).trim() : prev.original_url;
        const updated = {
          ...prev,
          bookmark_title: nextTitle || prev.bookmark_title,
          original_url: /^https?:\/\//i.test(nextUrl) ? nextUrl : prev.original_url,
          folder_path: patch.folder_path !== undefined ? String(patch.folder_path).trim() || '未分類' : prev.folder_path,
          category: patch.category !== undefined ? String(patch.category).trim() || '未分類' : prev.category,
          category_locked: patch.category !== undefined ? true : prev.category_locked,
          tags: Array.isArray(patch.tags) ? patch.tags : prev.tags,
          notes: patch.notes !== undefined ? String(patch.notes) : prev.notes,
          skip_scan: typeof patch.skip_scan === 'boolean' ? patch.skip_scan : prev.skip_scan,
        };

        let browserSync = syncToChrome ? 'unlinked' : 'not_requested';
        if (syncToChrome && prev.chrome_bookmark_id) {
          try {
            await chrome.bookmarks.update(prev.chrome_bookmark_id, {
              title: updated.bookmark_title,
              url: updated.original_url,
            });
            browserSync = 'updated';
          } catch {
            browserSync = 'failed';
          }
        }

        recordsMap.set(id, updated);
        await idbPutBookmark(updated);
        broadcastState(updated);
        sendResponse({ ok: true, data: { ...buildSnapshot({ includeRecords: true }), browserSync } });
        return;
      }

      case MSG_TYPE.BULK_UPDATE_RECORDS: {
        const { ids = [], patch = {} } = message.payload || {};
        const changed = [];
        for (const id of new Set(ids)) {
          const prev = recordsMap.get(id);
          if (!prev) continue;
          const suggestedTags = patch.suggestTags && !prev.tags?.length ? suggestBookmarkTags(prev) : [];
          if (patch.suggestTags && !suggestedTags.length) continue;
          const next = {
            ...prev,
            ...(suggestedTags.length ? { tags: suggestedTags } : {}),
            ...(typeof patch.skip_scan === 'boolean' ? { skip_scan: patch.skip_scan } : {}),
            ...(patch.category !== undefined ? { category: patch.category, category_locked: true } : {}),
            ...(Array.isArray(patch.addTags)
              ? { tags: [...new Set([...(prev.tags || []), ...patch.addTags])] }
              : {}),
            ...(Array.isArray(patch.removeTags)
              ? { tags: (prev.tags || []).filter((tag) => !patch.removeTags.includes(tag)) }
              : {}),
            ...(Array.isArray(patch.replaceTags)
              ? { tags: [...new Set(patch.replaceTags)] }
              : {}),
          };
          recordsMap.set(id, next);
          changed.push(next);
        }
        await idbBulkPutBookmarks(changed);
        broadcastState();
        sendResponse({ ok: true, data: { updated: changed.length, ...buildSnapshot({ includeRecords: true }) } });
        return;
      }

      case MSG_TYPE.DELETE_RECORDS: {
        const { ids = [] } = message.payload || {};
        const deleted = await removeWorkspaceRecords(ids);
        broadcastState();
        sendResponse({ ok: true, data: { deleted, ...buildSnapshot({ includeRecords: true }) } });
        return;
      }

      case MSG_TYPE.DELETE_FROM_CHROME_BOOKMARKS: {
        const { ids = [] } = message.payload || {};
        let removedFromChrome = 0;
        const removedDbIds = [];
        const failures = [];
        for (const id of new Set(ids)) {
          const rec = recordsMap.get(id);
          if (!rec?.chrome_bookmark_id) {
            failures.push({ id, reason: rec ? '未連結瀏覽器書籤' : '工作台記錄已不存在' });
            continue;
          }
          if (rec.chrome_bookmark_id) {
            try {
              await chrome.bookmarks.remove(rec.chrome_bookmark_id);
              removedFromChrome++;
            } catch {
              failures.push({ id, reason: '瀏覽器書籤已不存在或無法刪除' });
              continue;
            }
          }
          recordsMap.delete(id);
          removedDbIds.push(id);
        }
        await Promise.all([idbDeleteBookmarks(removedDbIds), schedulePersistMeta(true)]);
        broadcastState();
        sendResponse({
          ok: true,
          data: {
            deleted: removedDbIds.length,
            removedFromChrome,
            failures,
            ...buildSnapshot({ includeRecords: true }),
          },
        });
        return;
      }

      case MSG_TYPE.RECHECK_RECORDS: {
        const { ids = [], popupBookmark } = message.payload || {};
        let record;
        if (popupBookmark) {
          const tree = await chrome.bookmarks.getTree();
          const bookmark = findPopupBookmarks(tree, popupBookmark.url).find(({ id }) => id === popupBookmark.id);
          if (!bookmark) throw new Error('瀏覽器書籤已變更，請重新開啟快取視窗');
          record = findPopupRecord(bookmark.url, bookmark.id);
          if (!record || !record.chrome_bookmark_id) {
            const folderPath = buildFolderPathMap(extractChromeFolders(tree)).get(bookmark.parentId);
            record = {
              ...(record || createInitialRecord({
                original_url: bookmark.url, bookmark_title: bookmark.title, folder_path: folderPath,
              })),
              source: 'chrome_bookmarks', chrome_bookmark_id: bookmark.id, folder_path: folderPath || '未分類',
            };
            await idbPutBookmark(record);
            recordsMap.set(record.id, record);
            broadcastState(record, true);
          }
        }
        if (!await enqueueRechecks(record ? [record.id] : ids)) {
          sendResponse({ ok: false, error: '沒有選取任何要重新檢測的新項目' });
          return;
        }
        sendResponse({ ok: true, data: { ...buildSnapshot({ includeRecords: false }), record } });
        return;
      }

      case MSG_TYPE.SAVE_CLASSIFICATION_RULES: {
        const { rules } = message.payload || {};
        if (!Array.isArray(rules)) {
          sendResponse({ ok: false, error: '無效的規則格式' });
          return;
        }
        classificationRules = await saveClassificationRules(rules);
        broadcastState();
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: false }) });
        return;
      }

      case MSG_TYPE.RUN_AUTO_CLASSIFY: {
        const { forceOverwrite = false } = message.payload || {};
        const updatedList = classifyAllRecords(getAllRecordsArray(), classificationRules, {
          forceOverwrite,
          mapFolderFallback: settings.mapFolderToInitialCategory,
        });
        recordsMap = new Map(updatedList.map((r) => [r.id, r]));
        await idbBulkPutBookmarks(updatedList);
        broadcastState();
        sendResponse({ ok: true, data: buildSnapshot({ includeRecords: true }) });
        return;
      }

      case MSG_TYPE.RUN_AI_CLASSIFY: {
        const { batchLimit = 20, ids, organizeMode } = message.payload || {};
        if (organizeMode === 'tags' || organizeMode === 'folders') {
          const targets = [...new Set(Array.isArray(ids) ? ids : [])].slice(0, 12)
            .map((id) => recordsMap.get(id)).filter(Boolean);
          const choices = organizeMode === 'folders'
            ? extractChromeFolders(await chrome.bookmarks.getTree()).map(({ id, path }) => ({ id, path })) : [];
          const foldersById = new Map(choices.map((folder) => [folder.id, folder]));
          const results = await classifyBatchWithAI(targets, {
            provider: settings.aiProvider, apiKey: settings.aiApiKey, model: settings.aiModel,
            organizeMode, folders: choices,
          });
          const byId = new Map(results.filter((item) => item && typeof item.id === 'string').map((item) => [item.id, item]));
          const suggestions = targets.flatMap((record) => {
            const item = byId.get(record.id);
            if (!item) return [];
            const title = record.bookmark_title || record.original_url;
            if (organizeMode === 'folders') {
              const currentPath = record.folder_path || '';
              const reason = typeof item.reason === 'string' ? item.reason.trim().slice(0, 150) : '';
              const suggestion = { id: record.id, title, currentPath, reason };
              if (item.action === 'keep') return [{ ...suggestion, keep: true }];
              if (item.action === 'create') {
                const parent = foldersById.get(item.parentId);
                const name = typeof item.name === 'string' ? item.name.trim() : '';
                return parent && name && name.length <= 80 && !/[\/\r\n\t]/.test(name)
                  ? [{ ...suggestion, folder: { id: parent.id, path: `${parent.path} / ${name}`, newTitle: name } }] : [];
              }
              if (item.action !== 'move') return [];
              const folder = foldersById.get(item.folderId);
              if (!folder) return [];
              return folder.path === currentPath ? [{ ...suggestion, keep: true }] : [{ ...suggestion, folder }];
            }
            const tags = [...new Set((Array.isArray(item.tags) ? item.tags : [])
              .filter((tag) => typeof tag === 'string').map((tag) => tag.trim())
              .filter((tag) => tag && tag.length <= 80 && !/[,，]/.test(tag) && !record.tags?.includes(tag)))].slice(0, 3);
            return tags.length ? [{ id: record.id, title, tags }] : [];
          });
          sendResponse({ ok: true, data: { suggestions } });
          return;
        }
        const targets = getAllRecordsArray()
          .filter((r) => r.is_valid === true && (!r.category || r.category === '未分類'))
          .slice(0, batchLimit);

        if (targets.length === 0) {
          sendResponse({ ok: false, error: '目前沒有「有效且未分類」的書籤需要 AI 分類' });
          return;
        }

        const existingCategories = classificationRules.map((r) => r.name);
        const aiResults = await classifyBatchWithAI(targets, {
          provider: settings.aiProvider,
          apiKey: settings.aiApiKey,
          model: settings.aiModel,
          existingCategories,
        });

        const changed = [];
        for (const item of aiResults) {
          const prev = recordsMap.get(item.id);
          if (!prev) continue;
          const next = {
            ...prev,
            category: String(item.category || '').trim() || prev.category,
            tags: Array.isArray(item.tags) ? [...new Set([...(prev.tags || []), ...item.tags.map(String)])] : prev.tags,
          };
          recordsMap.set(prev.id, next);
          changed.push(next);
        }

        await idbBulkPutBookmarks(changed);
        broadcastState();
        sendResponse({
          ok: true,
          data: { classifiedCount: changed.length, ...buildSnapshot({ includeRecords: true }) },
        });
        return;
      }

      case MSG_TYPE.EXPORT_DATA: {
        const {
          format = 'markdown',
          filterMode = 'all',
          categoryFilter = 'all',
          groupBy = 'category',
          includeWorkspaceConfig = false,
          ids,
        } = message.payload || {};
        const requested = Array.isArray(ids) ? new Set(ids) : null;
        const all = requested ? getAllRecordsArray().filter(({ id }) => requested.has(id)) : getAllRecordsArray();
        const now = new Date();
        const ts = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const suffix = categoryFilter !== 'all' ? `${filterMode}-${categoryFilter}` : filterMode;

        let content;
        let mimeType;
        let filename;

        if (format === 'markdown' || format === 'md') {
          content = exportToMarkdownString(all, { filterMode, categoryFilter, groupBy, exportTime: now });
          mimeType = 'text/markdown;charset=utf-8';
          filename = `bookmark-report-${suffix}-${ts}.md`;
        } else if (format === 'csv') {
          content = exportToCsvString(all, { filterMode, categoryFilter });
          mimeType = 'text/csv;charset=utf-8';
          filename = `bookmark-audit-${suffix}-${ts}.csv`;
        } else if (format === 'html') {
          content = exportToNetscapeHtmlString(all, { filterMode, categoryFilter, groupBy });
          mimeType = 'text/html;charset=utf-8';
          filename = `bookmarks-cleaned-${suffix}-${ts}.html`;
        } else {
          content = exportToJsonString(all, {
            filterMode,
            categoryFilter,
            exportTime: now,
            includeWorkspaceConfig: Boolean(includeWorkspaceConfig),
            settings,
            classificationRules,
          });
          mimeType = 'application/json;charset=utf-8';
          filename = includeWorkspaceConfig
            ? `bookmark-workspace-backup-${ts}.json`
            : `bookmark-report-${suffix}-${ts}.json`;
        }

        sendResponse({ ok: true, data: { content, mimeType, filename } });
        return;
      }

      case MSG_TYPE.IMPORT_BOOKMARKS_JSON:
      case MSG_TYPE.IMPORT_BOOKMARKS_CSV: {
        const isCsv = message.type === MSG_TYPE.IMPORT_BOOKMARKS_CSV;
        const {
          jsonText,
          csvText,
          fileName = isCsv ? 'imported.csv' : 'imported.json',
          mergeMode = 'merge_update', // 'merge_update' | 'replace' | 'append'
          restoreEmbeddedConfig = true,
        } = message.payload || {};

        const parsed = isCsv
          ? parseExportedBookmarksCsv(csvText)
          : parseExportedBookmarksJson(jsonText);

        let restoredConfig = false;
        if (!isCsv && restoreEmbeddedConfig) {
          if (parsed.embeddedSettings) {
            settings = await saveSettings(sanitizeSettings(parsed.embeddedSettings, settings));
            restoredConfig = true;
          }
          if (parsed.embeddedRules) {
            const cleanRules = sanitizeClassificationRules(parsed.embeddedRules);
            if (cleanRules && cleanRules.length > 0) {
              classificationRules = await saveClassificationRules(cleanRules);
              restoredConfig = true;
            }
          }
        }

        let updatedCount = 0;
        let insertedCount = 0;

        if (mergeMode === 'merge_update') {
          const changed = [];
          const newUncheckedIds = [];
          const conflicts = [];
          for (const { row: incoming, match: existing, conflict } of planReportMerge(getAllRecordsArray(), parsed.items)) {
            if (conflict) {
              conflicts.push({ id: incoming.id, title: incoming.bookmark_title, reason: conflict });
              continue;
            }

            if (existing) {
              const catChanged = incoming.category && incoming.category !== existing.category;
              const merged = {
                ...existing,
                bookmark_title: incoming.bookmark_title || existing.bookmark_title,
                folder_path: incoming.folder_path || existing.folder_path,
                category: incoming.category || existing.category,
                category_locked: catChanged ? true : (incoming.category_locked || existing.category_locked),
                tags: Array.isArray(incoming.tags) ? incoming.tags : existing.tags,
                notes: incoming.notes !== undefined ? incoming.notes : existing.notes,
                extracted_summary: incoming.extracted_summary || existing.extracted_summary,
                page_title: incoming.page_title || existing.page_title,
                wayback_fallback_url: incoming.wayback_fallback_url || existing.wayback_fallback_url,
                // Keep existing checked status if incoming is UNCHECKED, otherwise adopt incoming
                check_result:
                  incoming.check_result && incoming.check_result !== CHECK_RESULT.UNCHECKED
                    ? incoming.check_result
                    : existing.check_result,
                is_valid:
                  incoming.check_result && incoming.check_result !== CHECK_RESULT.UNCHECKED
                    ? incoming.is_valid
                    : existing.is_valid,
                http_status: incoming.http_status || existing.http_status,
                checked_at: incoming.checked_at || existing.checked_at,
              };
              recordsMap.set(existing.id, merged);
              changed.push(merged);
              updatedCount++;
            } else {
              const uniqueId = allocateBookmarkId();
              const created = { ...incoming, id: uniqueId, record_uid: normalizeRecordUid(incoming.record_uid) || crypto.randomUUID() };
              recordsMap.set(uniqueId, created);
              changed.push(created);
              insertedCount++;
              if (created.check_result === CHECK_RESULT.UNCHECKED) {
                newUncheckedIds.push(uniqueId);
              }
            }
          }

          await idbBulkPutBookmarks(changed);
          if (newUncheckedIds.length > 0) {
            jobMeta.queueIds.push(...newUncheckedIds);
            if (jobMeta.status === 'idle' || jobMeta.status === 'completed') {
              jobMeta.status = 'ready';
            }
          }
          await schedulePersistMeta(true);
          broadcastState();
          sendResponse({
            ok: true,
            data: {
              importedCount: updatedCount + insertedCount,
              updatedCount,
              insertedCount,
              conflicts,
              restoredConfig,
              ...buildSnapshot({ includeRecords: true }),
            },
          });
          return;
        }

        // Explicit 'replace' or 'append' imports.
        jobGeneration++;
        const existingUrls = new Set(getAllRecordsArray().map((r) => r.original_url));
        const normalized = [];
        const seenUids = new Set();

        for (let i = 0; i < parsed.items.length; i++) {
          const item = parsed.items[i];
          if (mergeMode === 'append' && settings.deduplicateUrls && existingUrls.has(item.original_url)) {
            continue;
          }
          const uniqueId = allocateBookmarkId();
          const suppliedUid = normalizeRecordUid(item.record_uid);
          const recordUid = mergeMode !== 'append' && suppliedUid && !seenUids.has(suppliedUid)
            ? suppliedUid : crypto.randomUUID();
          seenUids.add(recordUid);
          normalized.push({ ...item, id: uniqueId, record_uid: recordUid });
        }

        const uncheckedIds = normalized
          .filter((r) => !r.skip_scan && r.check_result === CHECK_RESULT.UNCHECKED)
          .map((r) => r.id);

        if (mergeMode !== 'append') {
          recordsMap = new Map(normalized.map((r) => [r.id, r]));
          await idbReplaceAllBookmarks(normalized);
          jobMeta = {
            ...createEmptyJobMeta(),
            status: uncheckedIds.length > 0 ? 'ready' : (normalized.length > 0 ? 'completed' : 'idle'),
            sourceName: `${fileName} (${isCsv ? 'CSV 編輯匯入' : 'JSON 專案還原'})`,
            folderCount: parsed.folderCount,
            queueIds: uncheckedIds,
          };
        } else {
          for (const r of normalized) recordsMap.set(r.id, r);
          await idbBulkPutBookmarks(normalized);
          jobMeta.queueIds.push(...uncheckedIds);
          jobMeta.sourceName = jobMeta.sourceName ? `${jobMeta.sourceName} + ${fileName}` : fileName;
          if (uncheckedIds.length > 0 && (jobMeta.status === 'idle' || jobMeta.status === 'completed')) {
            jobMeta.status = 'ready';
          }
        }

        insertedCount = normalized.length;
        await schedulePersistMeta(true);
        broadcastState();
        sendResponse({
          ok: true,
          data: {
            importedCount: normalized.length,
            updatedCount,
            insertedCount,
            restoredConfig,
            ...buildSnapshot({ includeRecords: true }),
          },
        });
        return;
      }

      // ---- Live Chrome Bookmark Folder CRUD & Sync ----
      case MSG_TYPE.GET_CHROME_FOLDERS: {
        const tree = await chrome.bookmarks.getTree();
        const folders = extractChromeFolders(tree);
        sendResponse({ ok: true, data: { folders } });
        return;
      }

      case MSG_TYPE.CREATE_CHROME_FOLDER: {
        const { parentId, title } = message.payload || {};
        const cleanTitle = String(title || '').trim();
        if (!parentId || !cleanTitle) {
          sendResponse({ ok: false, error: '請選擇上層資料夾並輸入新資料夾名稱' });
          return;
        }
        const created = await chrome.bookmarks.create({ parentId: String(parentId), title: cleanTitle });
        const tree = await chrome.bookmarks.getTree();
        sendResponse({ ok: true, data: { created, folders: extractChromeFolders(tree) } });
        return;
      }

      case MSG_TYPE.RENAME_CHROME_FOLDER: {
        const { folderId, title } = message.payload || {};
        const cleanTitle = String(title || '').trim();
        if (!folderId || !cleanTitle) {
          sendResponse({ ok: false, error: '請輸入新的資料夾名稱' });
          return;
        }
        const beforeTree = await chrome.bookmarks.getTree();
        const beforeFolders = extractChromeFolders(beforeTree);
        const targetFolder = beforeFolders.find((f) => f.id === String(folderId));
        if (!targetFolder) {
          sendResponse({ ok: false, error: '找不到指定的資料夾' });
          return;
        }
        if (targetFolder.isSystem) {
          sendResponse({ ok: false, error: '系統預設根資料夾不可重新命名' });
          return;
        }

        await chrome.bookmarks.update(String(folderId), { title: cleanTitle });
        const afterTree = await chrome.bookmarks.getTree();
        const afterFolders = extractChromeFolders(afterTree);
        const updatedFolder = afterFolders.find((f) => f.id === String(folderId));

        // Update matching folder_path prefixes in local IndexedDB records
        if (updatedFolder && targetFolder.path !== updatedFolder.path) {
          const oldPrefix = targetFolder.path;
          const newPrefix = updatedFolder.path;
          const changed = [];
          for (const rec of recordsMap.values()) {
            if (rec.folder_path === oldPrefix || rec.folder_path.startsWith(`${oldPrefix} / `)) {
              const nextRec = {
                ...rec,
                folder_path: newPrefix + rec.folder_path.slice(oldPrefix.length),
              };
              recordsMap.set(rec.id, nextRec);
              changed.push(nextRec);
            }
          }
          if (changed.length > 0) await idbBulkPutBookmarks(changed);
          broadcastState();
        }

        sendResponse({ ok: true, data: { folders: afterFolders, ...buildSnapshot({ includeRecords: true }) } });
        return;
      }

      case MSG_TYPE.MOVE_CHROME_FOLDER: {
        const { folderId, targetParentId, expectedParentId, expectedIndex, targetIndex, anchorId, afterAnchor } = message.payload || {};
        if (!folderId || !targetParentId) {
          sendResponse({ ok: false, error: '請指定要移動的資料夾與目標上層資料夾' });
          return;
        }
        const beforeTree = await chrome.bookmarks.getTree();
        const beforeFolders = extractChromeFolders(beforeTree);
        const moving = beforeFolders.find((f) => f.id === String(folderId));
        if (!moving) {
          sendResponse({ ok: false, error: '找不到指定的資料夾' });
          return;
        }
        if (moving.isSystem) {
          sendResponse({ ok: false, error: '系統預設根資料夾不可移動' });
          return;
        }
        if (isDescendantFolder(beforeFolders, targetParentId, folderId)) {
          sendResponse({ ok: false, error: '不可將資料夾移動到自己或自己的子資料夾內' });
          return;
        }

        if ((expectedParentId !== undefined && moving.parentId !== expectedParentId) ||
            (expectedIndex !== undefined && moving.index !== expectedIndex)) {
          sendResponse({ ok: false, error: '資料夾位置已變更，請重新整理後再操作' });
          return;
        }
        const destination = { parentId: String(targetParentId) };
        if (anchorId) {
          const anchor = beforeFolders.find((folder) => folder.id === anchorId);
          if (!anchor || anchor.id === moving.id || anchor.parentId !== moving.parentId ||
              anchor.parentId !== destination.parentId || !Number.isInteger(anchor.index)) {
            sendResponse({ ok: false, error: '排序目標已變更，請重新整理後再操作' });
            return;
          }
          destination.index = anchor.index + (afterAnchor ? 1 : 0);
        } else if (Number.isInteger(targetIndex) && targetIndex >= 0) {
          destination.index = targetIndex;
          if (moving.parentId === destination.parentId && moving.index < targetIndex) destination.index++;
        }
        const movedNode = await chrome.bookmarks.move(String(folderId), destination);
        const afterTree = await chrome.bookmarks.getTree();
        const afterFolders = extractChromeFolders(afterTree);
        const moved = afterFolders.find((f) => f.id === String(folderId));

        if (moved && moving.path !== moved.path) {
          const oldPrefix = moving.path;
          const newPrefix = moved.path;
          const changed = [];
          for (const rec of recordsMap.values()) {
            if (rec.folder_path === oldPrefix || rec.folder_path.startsWith(`${oldPrefix} / `)) {
              const nextRec = {
                ...rec,
                folder_path: newPrefix + rec.folder_path.slice(oldPrefix.length),
              };
              recordsMap.set(rec.id, nextRec);
              changed.push(nextRec);
            }
          }
          if (changed.length > 0) await idbBulkPutBookmarks(changed);
          broadcastState();
        }

        const undoMove = {
          folderId,
          targetParentId: moving.parentId,
          targetIndex: moving.index,
          expectedParentId: movedNode.parentId,
          expectedIndex: movedNode.index,
        };
        sendResponse({ ok: true, data: { folders: afterFolders, undoMove, ...buildSnapshot({ includeRecords: true }) } });
        return;
      }

      case MSG_TYPE.DELETE_CHROME_FOLDER: {
        const { folderId } = message.payload || {};
        const beforeTree = await chrome.bookmarks.getTree();
        const beforeFolders = extractChromeFolders(beforeTree);
        const target = beforeFolders.find((f) => f.id === String(folderId));
        if (!target) {
          sendResponse({ ok: false, error: '找不到指定的資料夾' });
          return;
        }
        if (target.isSystem) {
          sendResponse({ ok: false, error: '系統預設根資料夾不可刪除' });
          return;
        }

        await chrome.bookmarks.removeTree(String(folderId));
        const afterTree = await chrome.bookmarks.getTree();
        sendResponse({ ok: true, data: { folders: extractChromeFolders(afterTree) } });
        return;
      }

      case MSG_TYPE.CREATE_BOOKMARK: {
        const { parentId, title, url, category = '', tags = [], notes = '' } = message.payload || {};
        const cleanUrl = String(url || '').trim();
        const cleanTitle = String(title || '').trim() || cleanUrl;
        if (!/^https?:\/\//i.test(cleanUrl)) {
          sendResponse({ ok: false, error: '請輸入有效的 http:// 或 https:// 網址' });
          return;
        }
        if (!parentId) {
          sendResponse({ ok: false, error: '請選擇目標瀏覽器書籤資料夾' });
          return;
        }

        const created = await chrome.bookmarks.create({
          parentId: String(parentId),
          title: cleanTitle,
          url: cleanUrl,
        });

        const tree = await chrome.bookmarks.getTree();
        const folders = extractChromeFolders(tree);
        const pathMap = buildFolderPathMap(folders);
        const folderPath = pathMap.get(String(parentId)) || '書籤列';

        const newRecord = createInitialRecord({
          source: 'chrome_bookmarks',
          chrome_bookmark_id: String(created.id),
          original_url: cleanUrl,
          bookmark_title: cleanTitle,
          folder_path: folderPath,
        });
        if (category && category.trim()) {
          newRecord.category = category.trim();
          newRecord.category_locked = true;
        }
        newRecord.tags = Array.isArray(tags) ? tags : [];
        newRecord.notes = String(notes || '');

        recordsMap.set(newRecord.id, newRecord);
        await idbPutBookmark(newRecord);
        broadcastState(newRecord);
        sendResponse({ ok: true, data: { folders, ...buildSnapshot({ includeRecords: true }) } });
        return;
      }

      case MSG_TYPE.MOVE_RECORDS_TO_FOLDER: {
        const { ids = [], targetFolderId, newFolderTitle } = message.payload || {};
        if (!targetFolderId || ids.length === 0) {
          sendResponse({ ok: false, error: '請選取書籤並指定目標資料夾' });
          return;
        }

        const tree = await chrome.bookmarks.getTree();
        const folders = extractChromeFolders(tree);
        const pathMap = buildFolderPathMap(folders);
        let targetId = String(targetFolderId);
        let targetPath = pathMap.get(targetId);
        if (!targetPath) {
          sendResponse({ ok: false, error: '找不到指定的目標瀏覽器資料夾' });
          return;
        }
        if (newFolderTitle !== undefined) {
          const title = typeof newFolderTitle === 'string' ? newFolderTitle.trim() : '';
          if (!title || title.length > 80 || /[\/\r\n\t]/.test(title)) throw new Error('新的資料夾名稱無效');
          if (!ids.some((id) => recordsMap.has(id))) throw new Error('找不到要移動的書籤');
          const children = await chrome.bookmarks.getChildren(targetId);
          const existing = children.find((node) => !node.url && node.title.trim() === title);
          const destination = existing || await chrome.bookmarks.create({ parentId: targetId, title });
          targetId = String(destination.id);
          targetPath += ` / ${title}`;
        }

        let movedCount = 0;
        let createdCount = 0;
        const changed = [];

        for (const id of ids) {
          const rec = recordsMap.get(id);
          if (!rec) continue;
          const bookmarkUrl = rec.is_valid === true ? (rec.final_url || rec.original_url) : rec.original_url;
          let chromeId = rec.chrome_bookmark_id;

          if (chromeId) {
            try {
              await chrome.bookmarks.move(String(chromeId), { parentId: targetId });
              movedCount++;
            } catch {
              // Recreate if it was removed externally
              const node = await chrome.bookmarks.create({
                parentId: targetId,
                title: rec.bookmark_title || bookmarkUrl,
                url: bookmarkUrl,
              });
              chromeId = String(node.id);
              createdCount++;
            }
          } else {
            const node = await chrome.bookmarks.create({
              parentId: targetId,
              title: rec.bookmark_title || bookmarkUrl,
              url: bookmarkUrl,
            });
            chromeId = String(node.id);
            createdCount++;
          }

          const nextRec = {
            ...rec,
            source: 'chrome_bookmarks',
            chrome_bookmark_id: chromeId,
            folder_path: targetPath,
          };
          recordsMap.set(rec.id, nextRec);
          changed.push(nextRec);
        }

        await idbBulkPutBookmarks(changed);
        broadcastState();
        const afterTree = await chrome.bookmarks.getTree();
        sendResponse({
          ok: true,
          data: {
            movedCount,
            createdCount,
            folders: extractChromeFolders(afterTree),
            ...buildSnapshot({ includeRecords: true }),
          },
        });
        return;
      }

      case MSG_TYPE.SYNC_TO_CHROME_BOOKMARKS: {
        const {
          targetParentId,
          newRootFolderName = '',
          filterMode = 'valid',
          categoryFilter = 'all',
          groupBy = 'category',
          actionMode = 'move_or_create', // 'move_or_create' | 'copy_new'
          previewOnly = false,
          previewToken,
          replacementConfirmation,
          categoryPaths,
        } = message.payload || {};

        if (!targetParentId) {
          sendResponse({ ok: false, error: '請選擇目標瀏覽器根資料夾' });
          return;
        }

        const replacing = actionMode === 'replace_all';
        if (replacing && !previewOnly &&
            (!previewToken || replacementConfirmation !== '替換全部書籤' || browserReplacementRunning)) {
          sendResponse({ ok: false, error: '請先備份、預覽並確認全量替換，或等候目前作業完成' });
          return;
        }
        const targets = replacing ? getAllRecordsArray() : filterItems(getAllRecordsArray(), filterMode, categoryFilter);
        if (targets.length === 0) {
          sendResponse({ ok: false, error: '目前篩選條件下沒有可寫回瀏覽器的書籤' });
          return;
        }

        const beforeTree = await chrome.bookmarks.getTree();
        const destination = extractChromeFolders(beforeTree).find(({ id }) => id === String(targetParentId));
        if (!destination) {
          sendResponse({ ok: false, error: '找不到目標資料夾，請重新整理後再試' });
          return;
        }
        const replacement = replacing ? replacementPlan(beforeTree, String(targetParentId)) : null;
        if (previewOnly || previewToken) {
          const input = JSON.stringify([beforeTree, targetParentId, newRootFolderName, groupBy, actionMode, categoryPaths,
            targets.map((record) => [record.id, record.chrome_bookmark_id, record.bookmark_title,
              record.category, record.folder_path, record.original_url, record.final_url, record.is_valid])]);
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
          const token = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
          if (previewOnly) {
            sendResponse({ ok: true, data: {
              token, count: targets.length, path: destination.path,
              ...(replacement ? { oldBookmarkCount: replacement.oldBookmarkCount, backupHtml: exportBrowserTree(beforeTree, getAllRecordsArray()) } : {}),
            } });
            return;
          }
          if (previewToken !== token) {
            sendResponse({ ok: false, error: '書籤或資料夾已變更，請重新預覽並確認' });
            return;
          }
        }

        if (replacing) {
          if (browserReplacementRunning || jobMeta.status === 'running' || jobMeta.inFlightIds?.length) {
            sendResponse({ ok: false, error: '請先停止檢測並等候正在進行的作業結束' });
            return;
          }
          browserReplacementRunning = true;
          try {
            const result = await replaceBrowserBookmarks(chrome.bookmarks, beforeTree, targets, {
              targetId: String(targetParentId),
              title: String(newRootFolderName).trim(),
              groupBy,
              categoryPaths,
            });
            const folders = extractChromeFolders(await chrome.bookmarks.getTree());
            const paths = buildFolderPathMap(folders);
            const updated = result.links.map(({ record, node }) => ({
              ...recordsMap.get(record.id),
              chrome_bookmark_id: node.id,
              source: 'chrome_bookmarks',
              folder_path: paths.get(node.parentId) || record.folder_path,
            }));
            if (updated.length) {
              await idbBulkPutBookmarks(updated);
              for (const record of updated) recordsMap.set(record.id, record);
              broadcastState();
            }
            sendResponse({ ok: true, data: {
              ...buildSnapshot({ includeRecords: true }),
              folders,
              createdBookmarks: result.links.length,
              removedItems: result.removedItems,
              failures: result.failures,
              completed: result.completed,
            } });
          } finally {
            browserReplacementRunning = false;
          }
          return;
        }

        let baseParentId = String(targetParentId);
        let createdFolders = 0;

        if (String(newRootFolderName).trim()) {
          const rootRes = await ensureChromeFolderPath(chrome.bookmarks, baseParentId, [String(newRootFolderName).trim()]);
          baseParentId = rootRes.folderId;
          createdFolders += rootRes.createdFolders;
        }

        // Cache ensured folder paths to minimize Chrome API calls
        const pathCache = new Map();
        let movedCount = 0;
        let createdBookmarks = 0;
        const changed = [];
        const failures = [];

        for (const { record: rec, segments } of planBookmarkPlacements(targets, groupBy, categoryPaths)) {
          try {
          const cacheKey = segments.join(' / ');

          let leafFolderId = pathCache.get(cacheKey);
          if (!leafFolderId) {
            const res = await ensureChromeFolderPath(chrome.bookmarks, baseParentId, segments);
            leafFolderId = res.folderId;
            createdFolders += res.createdFolders;
            pathCache.set(cacheKey, leafFolderId);
          }

          const url = rec.is_valid === true ? (rec.final_url || rec.original_url) : rec.original_url;
          let nextChromeId = rec.chrome_bookmark_id;

          if (actionMode === 'move_or_create' && nextChromeId) {
            try {
              await chrome.bookmarks.move(String(nextChromeId), { parentId: leafFolderId });
              movedCount++;
            } catch {
              const node = await chrome.bookmarks.create({
                parentId: leafFolderId,
                title: rec.bookmark_title || url,
                url,
              });
              nextChromeId = String(node.id);
              createdBookmarks++;
            }
          } else {
            const node = await chrome.bookmarks.create({
              parentId: leafFolderId,
              title: rec.bookmark_title || url,
              url,
            });
            if (actionMode === 'move_or_create') {
              nextChromeId = String(node.id);
            }
            createdBookmarks++;
          }

          changed.push({
            ...rec,
            chrome_bookmark_id: nextChromeId,
            source: nextChromeId ? 'chrome_bookmarks' : rec.source,
            _leafFolderId: leafFolderId,
          });
          } catch {
            failures.push({ id: rec.id, title: rec.bookmark_title, reason: '瀏覽器拒絕寫入此書籤或資料夾' });
          }
        }

        // Refresh full paths from Chrome tree so local folder_path stays 100% accurate
        const afterTree = await chrome.bookmarks.getTree();
        const afterFolders = extractChromeFolders(afterTree);
        const pathMap = buildFolderPathMap(afterFolders);

        const persisted = changed.map((item) => {
          const { _leafFolderId, ...clean } = item;
          const updatedPath = actionMode === 'move_or_create'
            ? (pathMap.get(_leafFolderId) || clean.folder_path)
            : clean.folder_path;
          const finalRec = { ...clean, folder_path: updatedPath };
          recordsMap.set(finalRec.id, finalRec);
          return finalRec;
        });

        await idbBulkPutBookmarks(persisted);
        broadcastState();

        sendResponse({
          ok: true,
          data: {
            totalProcessed: persisted.length,
            createdFolders,
            movedCount,
            createdBookmarks,
            failures,
            folders: afterFolders,
            ...buildSnapshot({ includeRecords: true }),
          },
        });
        return;
      }

      case MSG_TYPE.EXPORT_CONFIG: {
        const { includeApiKey = false } = message.payload || {};
        const now = new Date();
        const ts = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const content = exportConfigToJsonString({
          settings,
          classificationRules,
          includeApiKey: Boolean(includeApiKey),
          exportTime: now,
        });
        sendResponse({
          ok: true,
          data: {
            content,
            mimeType: 'application/json;charset=utf-8',
            filename: `bookmark-audit-studio-config-${ts}.json`,
          },
        });
        return;
      }

      case MSG_TYPE.IMPORT_CONFIG: {
        const { jsonText } = message.payload || {};
        const validated = parseAndValidateConfigJson(jsonText, {
          currentSettings: settings,
          currentRules: classificationRules,
        });
        settings = await saveSettings(validated.settings);
        classificationRules = await saveClassificationRules(validated.classificationRules);
        broadcastState();
        sendResponse({
          ok: true,
          data: {
            importedSettings: validated.importedSettings,
            importedRulesCount: validated.importedRulesCount,
            ...buildSnapshot({ includeRecords: false }),
          },
        });
        return;
      }

      default:
        sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || String(err) });
  }).finally(() => {
    if (popupWrite) popupWriteRunning = false;
  });

  return true;
});

ensureInitialized().catch(() => {});
