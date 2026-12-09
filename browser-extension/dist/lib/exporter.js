import { CHECK_RESULT, getStatusLabel, resolveStatusCode, SCAN_STATUS_LIST } from './constants.js';
import { createBookmarkExportIdAllocator } from './import-identity.js';

/**
 * Filter bookmark items by mode or category.
 * filterMode: 'all' | 'valid' | 'invalid' | 'category:<name>'
 */
export function filterItems(items, filterMode = 'all', categoryFilter = 'all') {
  let list = Array.isArray(items) ? items : [];
  if (filterMode === 'valid') {
    list = list.filter((item) => item.is_valid === true);
  } else if (filterMode === 'invalid') {
    list = list.filter((item) => item.is_valid === false || item.is_valid === 'unknown');
  }
  if (categoryFilter && categoryFilter !== 'all') {
    list = list.filter((item) => (item.category || '未分類') === categoryFilter);
  }
  return list;
}

/**
 * Compute Workspace dashboard summary stats.
 */
export function computeSummary(items) {
  const list = Array.isArray(items) ? items : [];
  let valid = 0;
  let invalid = 0;
  let unknown = 0;
  let unchecked = 0;
  let classified = 0;
  const byStatus = {};
  const byCategory = {};

  for (const key of SCAN_STATUS_LIST) {
    byStatus[key] = 0;
  }
  byStatus[CHECK_RESULT.UNCHECKED] = 0;

  for (const item of list) {
    const status = item.check_result || CHECK_RESULT.UNCHECKED;
    byStatus[status] = (byStatus[status] || 0) + 1;

    if (status === CHECK_RESULT.UNCHECKED) {
      unchecked++;
    } else if (item.is_valid === true) {
      valid++;
    } else if (item.is_valid === 'unknown') {
      unknown++;
      invalid++;
    } else {
      invalid++;
    }

    const cat = item.category || '未分類';
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    if (cat !== '未分類') {
      classified++;
    }
  }

  return {
    total: list.length,
    checked: list.length - unchecked,
    unchecked,
    valid,
    invalid,
    unknown,
    classified,
    unclassified: list.length - classified,
    by_status: byStatus,
    by_category: byCategory,
  };
}

/**
 * Build Section 4.1 JSON export payload.
 */
export function buildJsonPayload(
  items,
  {
    filterMode = 'all',
    categoryFilter = 'all',
    exportTime = new Date(),
    includeWorkspaceConfig = false,
    settings = null,
    classificationRules = null,
  } = {}
) {
  const filtered = filterItems(items, filterMode, categoryFilter);
  const stats = computeSummary(filtered);
  const isoTime = exportTime instanceof Date ? exportTime.toISOString().replace(/\.\d{3}Z$/, 'Z') : String(exportTime);

  const payload = {
    schema: 'bookmark-audit-studio-export',
    schema_version: 2,
    export_time: isoTime,
    summary: {
      total: stats.total,
      valid: stats.valid,
      invalid: stats.invalid,
      classified: stats.classified,
      unclassified: stats.unclassified,
      by_status: stats.by_status,
      by_category: stats.by_category,
    },
    items: filtered.map((item) => ({
      id: item.id,
      ...(item.record_uid ? { record_uid: item.record_uid } : {}),
      source: item.source || 'html_import',
      original_url: item.original_url,
      final_url: item.final_url || item.original_url,
      folder_path: item.folder_path || '未分類',
      category: item.category || '未分類',
      category_locked: Boolean(item.category_locked),
      tags: Array.isArray(item.tags) ? item.tags : [],
      bookmark_title: item.bookmark_title || item.original_url,
      page_title: item.page_title || '',
      http_status: typeof item.http_status === 'number' ? item.http_status : 0,
      check_result: item.check_result || CHECK_RESULT.UNCHECKED,
      check_result_label: getStatusLabel(item.check_result || CHECK_RESULT.UNCHECKED),
      is_valid: item.is_valid,
      extracted_summary: item.extracted_summary || '',
      wayback_fallback_url: item.wayback_fallback_url || null,
      notes: item.notes || '',
      checked_at: item.checked_at || null,
    })),
  };

  if (includeWorkspaceConfig) {
    if (settings) {
      payload.settings = { ...settings, aiApiKey: '' };
    }
    if (Array.isArray(classificationRules)) {
      payload.classification_rules = classificationRules;
    }
  }

  return payload;
}

/**
 * Parse a previously exported Bookmark Audit Studio JSON file (for cross-machine restore & re-editing).
 */
export function parseExportedBookmarksJson(jsonText) {
  if (!jsonText || typeof jsonText !== 'string') {
    throw new Error('JSON 檔案內容為空');
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式無效，請確認檔案未損毀');
  }

  const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
  if (!rawItems) {
    throw new Error('找不到有效的 items 書籤陣列欄位');
  }

  const validStatuses = new Set(Object.values(CHECK_RESULT));
  const items = [];
  const folders = new Set();

  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    if (!raw || typeof raw !== 'object') continue;
    const origUrl = String(raw.original_url || raw.url || '').trim();
    if (!/^https?:\/\//i.test(origUrl)) continue;

    const folderPath = String(raw.folder_path || '未分類').trim() || '未分類';
    folders.add(folderPath);
    const checkResult = validStatuses.has(raw.check_result) ? raw.check_result : CHECK_RESULT.UNCHECKED;
    const isValid =
      raw.is_valid === true || raw.is_valid === false || raw.is_valid === 'unknown'
        ? raw.is_valid
        : checkResult === CHECK_RESULT.VALID
          ? true
          : checkResult === CHECK_RESULT.UNCHECKED || checkResult === CHECK_RESULT.BLOCKED_WAF
            ? 'unknown'
            : false;

    items.push({
      id: String(raw.id || `bm_json_${i + 1}`),
      record_uid: String(raw.record_uid || '').trim(),
      source: 'json_import',
      chrome_bookmark_id: null,
      original_url: origUrl,
      final_url: String(raw.final_url || origUrl).trim() || origUrl,
      folder_path: folderPath,
      category: String(raw.category || '未分類').trim() || '未分類',
      category_locked: Boolean(raw.category_locked),
      tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      bookmark_title: String(raw.bookmark_title || origUrl).trim() || origUrl,
      page_title: String(raw.page_title || '').trim(),
      http_status: Number.isFinite(Number(raw.http_status)) ? Number(raw.http_status) : 0,
      check_result: checkResult,
      is_valid: isValid,
      extracted_summary: String(raw.extracted_summary || ''),
      wayback_fallback_url: raw.wayback_fallback_url ? String(raw.wayback_fallback_url) : null,
      notes: String(raw.notes || ''),
      checked_at: raw.checked_at ? String(raw.checked_at) : null,
    });
  }

  return {
    items,
    folderCount: folders.size,
    embeddedSettings: parsed?.settings && typeof parsed.settings === 'object' ? parsed.settings : null,
    embeddedRules: Array.isArray(parsed?.classification_rules) ? parsed.classification_rules : null,
  };
}

export function exportToJsonString(items, options = {}) {
  return JSON.stringify(buildJsonPayload(items, options), null, 2);
}

function formatReadableTime(dateObj) {
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function escapeMarkdownLinkText(text) {
  return (text || '').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\r?\n/g, ' ').trim();
}

/**
 * Build Section 4.2 compliant Markdown report.
 * Supports groupBy: 'category' (default) | 'folder'
 */
export function exportToMarkdownString(
  items,
  { filterMode = 'all', categoryFilter = 'all', groupBy = 'category', exportTime = new Date() } = {}
) {
  const filtered = filterItems(items, filterMode, categoryFilter);
  const stats = computeSummary(filtered);

  const lines = [];
  lines.push('# 書籤資產盤點與分類報告');
  lines.push(`- **匯出時間**：${formatReadableTime(exportTime)}`);
  lines.push(`- **統計總覽**：共 ${stats.total} 筆（有效：${stats.valid} 筆 / 失效：${stats.invalid} 筆）`);

  const nonZeroErrors = Object.entries(stats.by_status)
    .filter(([status, count]) => status !== CHECK_RESULT.VALID && status !== CHECK_RESULT.UNCHECKED && count > 0)
    .map(([status, count]) => `\`${getStatusLabel(status)}\`: ${count}`)
    .join('、');

  if (nonZeroErrors) {
    lines.push(`- **異常狀態分布**：${nonZeroErrors}`);
  }
  lines.push('');

  const groups = new Map();
  const invalidBucketKey = '待清理 / 失效連結';

  for (const item of filtered) {
    let key;
    if (groupBy === 'folder') {
      key = item.folder_path || '未分類';
    } else {
      key = item.is_valid === false ? invalidBucketKey : (item.category || '未分類');
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  // Put 未分類 and invalid bucket at the bottom when grouping by category
  const orderedKeys = [...groups.keys()];
  if (groupBy === 'category') {
    if (groups.has('未分類')) {
      orderedKeys.splice(orderedKeys.indexOf('未分類'), 1);
      orderedKeys.push('未分類');
    }
    if (groups.has(invalidBucketKey)) {
      orderedKeys.splice(orderedKeys.indexOf(invalidBucketKey), 1);
      orderedKeys.push(invalidBucketKey);
    }
  }

  for (const groupName of orderedKeys) {
    const groupItems = groups.get(groupName);
    lines.push(groupBy === 'folder' ? `## 📁 ${groupName}` : `## 🏷️ 分類：${groupName}`);

    for (const item of groupItems) {
      const title = escapeMarkdownLinkText(item.bookmark_title || item.original_url);
      const url = item.is_valid === true ? (item.final_url || item.original_url) : item.original_url;
      const tagsStr = Array.isArray(item.tags) && item.tags.length > 0 ? ` \`標籤: ${item.tags.join(', ')}\`` : '';

      if (item.is_valid === true) {
        const statusTag = item.http_status ? `正常有效 · HTTP ${item.http_status}` : getStatusLabel(item.check_result);
        lines.push(`- ✅ **[${title}](${url})** \`${statusTag}\`${tagsStr}`);
        if (item.extracted_summary) {
          lines.push(`  > ${item.extracted_summary.replace(/\r?\n/g, ' ')}`);
        }
      } else if (item.is_valid === 'unknown') {
        const statusText = `${getStatusLabel(item.check_result)} (${item.check_result})`;
        lines.push(`- 🛡️ **[${title}](${url})** \`${statusText}\`${tagsStr}`);
        if (item.extracted_summary) {
          lines.push(`  > ${item.extracted_summary.replace(/\r?\n/g, ' ')}`);
        }
      } else {
        const statusText = `${getStatusLabel(item.check_result)} (${item.check_result})`;
        lines.push(`- ❌ ~~[${title}](${url})~~ \`${statusText}\``);
        if (item.wayback_fallback_url) {
          lines.push(`  - 🕰️ 歷史快照備份：[Wayback Machine 存檔](${item.wayback_fallback_url})`);
        }
        if (item.extracted_summary) {
          lines.push(`  > ${item.extracted_summary.replace(/\r?\n/g, ' ')}`);
        }
      }
      if (item.notes) {
        lines.push(`  - 📝 備註：${item.notes.replace(/\r?\n/g, ' ')}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportToCsvString(items, { filterMode = 'all', categoryFilter = 'all' } = {}) {
  const filtered = filterItems(items, filterMode, categoryFilter);
  const headers = [
    'ID',
    '來源',
    '分類',
    '標籤',
    '原始資料夾',
    '書籤標題',
    '網頁標題',
    '檢測狀態',
    '狀態代碼',
    '是否有效',
    'HTTP狀態碼',
    '原始網址',
    '最終網址',
    '前300字摘要',
    'Wayback快照',
    '備註',
    '檢測時間',
    'record_uid',
  ];

  const rows = [headers.map(escapeCsvCell).join(',')];
  for (const item of filtered) {
    const statusCode = item.check_result || CHECK_RESULT.UNCHECKED;
    rows.push(
      [
        item.id || '',
        item.source || 'html_import',
        item.category || '未分類',
        Array.isArray(item.tags) ? item.tags.join(', ') : '',
        item.folder_path || '未分類',
        item.bookmark_title || '',
        item.page_title || '',
        getStatusLabel(statusCode),
        statusCode,
        item.is_valid === true ? '有效' : item.is_valid === 'unknown' ? '待確認' : '失效',
        item.http_status ?? 0,
        item.original_url || '',
        item.final_url || item.original_url || '',
        item.extracted_summary || '',
        item.wayback_fallback_url || '',
        item.notes || '',
        item.checked_at || '',
        item.record_uid || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * RFC 4180 compliant CSV parser supporting UTF-8 BOM, quoted commas,
 * escaped quotes (""), and multiline quoted cells (Excel / Google Sheets compatible).
 */
export function parseCsvRows(csvText) {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const CSV_HEADER_ALIASES = Object.freeze({
  id: 'id',
  record_uid: 'record_uid',
  來源: 'source',
  source: 'source',
  分類: 'category',
  category: 'category',
  標籤: 'tags',
  tags: 'tags',
  原始資料夾: 'folder_path',
  資料夾路徑: 'folder_path',
  folder_path: 'folder_path',
  folder: 'folder_path',
  書籤標題: 'bookmark_title',
  網站名稱: 'bookmark_title',
  標題: 'bookmark_title',
  bookmark_title: 'bookmark_title',
  title: 'bookmark_title',
  網頁標題: 'page_title',
  page_title: 'page_title',
  檢測狀態: 'check_result_label',
  狀態代碼: 'check_result',
  check_result: 'check_result',
  status: 'check_result',
  是否有效: 'is_valid',
  is_valid: 'is_valid',
  http狀態碼: 'http_status',
  http_status: 'http_status',
  原始網址: 'original_url',
  網址: 'original_url',
  original_url: 'original_url',
  url: 'original_url',
  最終網址: 'final_url',
  final_url: 'final_url',
  前300字摘要: 'extracted_summary',
  摘要: 'extracted_summary',
  extracted_summary: 'extracted_summary',
  summary: 'extracted_summary',
  wayback快照: 'wayback_fallback_url',
  wayback_fallback_url: 'wayback_fallback_url',
  備註: 'notes',
  notes: 'notes',
  檢測時間: 'checked_at',
  checked_at: 'checked_at',
});

/**
 * Parse a CSV file (exported from this tool or edited in Excel / Google Sheets) into normalized bookmark records.
 */
export function parseExportedBookmarksCsv(csvText) {
  if (!csvText || typeof csvText !== 'string') {
    throw new Error('CSV 檔案內容為空');
  }

  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error('CSV 檔案必須包含標題列與至少一筆資料');
  }

  const headerRow = rows[0];
  const colIndexByField = {};
  headerRow.forEach((rawHeader, idx) => {
    const key = String(rawHeader || '').trim().toLowerCase();
    const mapped = CSV_HEADER_ALIASES[key] || CSV_HEADER_ALIASES[String(rawHeader || '').trim()];
    if (mapped && colIndexByField[mapped] === undefined) {
      colIndexByField[mapped] = idx;
    }
  });

  if (colIndexByField.original_url === undefined && colIndexByField.final_url === undefined) {
    throw new Error('CSV 缺少網址欄位（請確認包含「原始網址」或 original_url / url 欄位）');
  }

  const validStatuses = new Set(Object.values(CHECK_RESULT));
  const items = [];
  const folders = new Set();

  const getCell = (r, field) => {
    const idx = colIndexByField[field];
    return idx !== undefined && idx < r.length ? String(r[idx] ?? '').trim() : '';
  };

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const origUrl = getCell(r, 'original_url') || getCell(r, 'final_url');
    if (!/^https?:\/\//i.test(origUrl)) continue;

    const finalUrl = getCell(r, 'final_url') || origUrl;
    const folderPath = getCell(r, 'folder_path') || '未分類';
    folders.add(folderPath);

    const rawStatusCode = getCell(r, 'check_result');
    const rawStatusLabel = getCell(r, 'check_result_label');
    const checkResult = resolveStatusCode(rawStatusCode || rawStatusLabel);

    const rawValid = getCell(r, 'is_valid').toLowerCase();
    const isValid =
      rawValid === 'true' || rawValid === '有效'
        ? true
        : rawValid === 'false' || rawValid === '失效'
          ? false
          : rawValid === 'unknown' || rawValid === '待確認'
            ? 'unknown'
            : checkResult === CHECK_RESULT.VALID
              ? true
              : checkResult === CHECK_RESULT.UNCHECKED || checkResult === CHECK_RESULT.BLOCKED_WAF
                ? 'unknown'
                : false;

    const rawCategory = getCell(r, 'category') || '未分類';
    const rawTags = getCell(r, 'tags');
    const tags = rawTags
      ? [...new Set(rawTags.split(/[,，;；]/).map((t) => t.trim()).filter(Boolean))]
      : [];

    const httpStatusNum = Number(getCell(r, 'http_status'));

    items.push({
      id: getCell(r, 'id') || `bm_csv_${i}`,
      record_uid: getCell(r, 'record_uid'),
      source: getCell(r, 'source') || 'csv_import',
      chrome_bookmark_id: null,
      original_url: origUrl,
      final_url: finalUrl,
      folder_path: folderPath,
      category: rawCategory,
      category_locked: rawCategory !== '未分類',
      tags,
      bookmark_title: getCell(r, 'bookmark_title') || origUrl,
      page_title: getCell(r, 'page_title'),
      http_status: Number.isFinite(httpStatusNum) ? httpStatusNum : 0,
      check_result: checkResult,
      is_valid: isValid,
      extracted_summary: getCell(r, 'extracted_summary'),
      wayback_fallback_url: getCell(r, 'wayback_fallback_url') || null,
      notes: getCell(r, 'notes'),
      checked_at: getCell(r, 'checked_at') || null,
    });
  }

  if (items.length === 0) {
    throw new Error('CSV 中沒有解析到任何有效的 http/https 書籤網址');
  }

  return {
    items,
    folderCount: folders.size,
  };
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function exportToNetscapeHtmlString(items, { filterMode = 'valid', categoryFilter = 'all', groupBy = 'category' } = {}) {
  const filtered = filterItems(items, filterMode, categoryFilter);
  const exportId = createBookmarkExportIdAllocator(filtered);
  const groups = new Map();

  for (const item of filtered) {
    const key = groupBy === 'folder' ? (item.folder_path || '未分類') : (item.category || '未分類');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- Exported by 書籤檢測分類工作室（Bookmark Audit Studio） -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Cleaned Bookmarks</TITLE>',
    '<H1>Cleaned Bookmarks</H1>',
    '<DL><p>',
  ];

  const nowTs = Math.floor(Date.now() / 1000);
  for (const [groupName, list] of groups.entries()) {
    lines.push(`    <DT><H3 ADD_DATE="${nowTs}" LAST_MODIFIED="${nowTs}">${escapeHtmlAttr(groupName)}</H3>`);
    lines.push('    <DL><p>');
    for (const item of list) {
      const url = item.is_valid === true ? (item.final_url || item.original_url) : item.original_url;
      lines.push(`        <DT><A HREF="${escapeHtmlAttr(url)}" ADD_DATE="${nowTs}" DATA-BOOKMARK-ID="${escapeHtmlAttr(exportId(item.id))}">${escapeHtmlAttr(item.bookmark_title || url)}</A>`);
    }
    lines.push('    </DL><p>');
  }

  lines.push('</DL><p>');
  return lines.join('\n');
}
