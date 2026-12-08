import {
  AI_MODEL_PRESETS,
  CHECK_RESULT,
  CHECK_RESULT_META,
  DEFAULT_CLASSIFICATION_RULES,
  MSG_TYPE,
  SCAN_STATUS_LIST,
} from '../lib/constants.js';
import { exportToMarkdownString, filterItems } from '../lib/exporter.js';

const VIEW_TITLES = {
  all: '全部書籤（主資料表格）',
  tasks: '檢測任務中心',
  categories: '分類標籤管理',
  folders: '瀏覽器資料夾管理與雙向同步',
  cleanup: '失效清理區',
  settings: '系統設定',
};

const JOB_LABELS = {
  idle: ['待機中', 'pill-idle'],
  ready: ['就緒', 'pill-ready'],
  running: ['檢測中', 'pill-running'],
  paused: ['已暫停', 'pill-paused'],
  completed: ['已完成', 'pill-completed'],
};

let state = {
  settings: {},
  classificationRules: [],
  job: {},
  summary: {},
  records: [],
};

let chromeFolders = [];
let currentView = 'all';
let currentPage = 1;
let pageSize = 50;
let sortField = 'checked_at';
let sortDir = 'desc';
let selectedIds = new Set();
let cleanupSelectedIds = new Set();
let cleanupFilter = 'ALL_BAD';
let settingsHydrated = false;
let toastTimer = null;
let liveRenderTimer = null;

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendBg(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, payload });
  if (!res?.ok) throw new Error(res?.error || '操作失敗');
  return res.data;
}

function getCategoryColor(name) {
  const r = (state.classificationRules || []).find((x) => x.name === name);
  return r?.color || '#64748b';
}

function downloadFile(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  if (chrome.downloads?.download) {
    chrome.downloads.download({ url, filename, saveAs: true }).finally(() => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    });
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

// ============================================================
// Navigation
// ============================================================
function switchView(viewName) {
  currentView = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  $('pageTitle').textContent = VIEW_TITLES[viewName] || '書籤檢測分類工作室（Bookmark Audit Studio）';

  if (viewName === 'all') renderDataGrid();
  if (viewName === 'tasks') renderTaskCenter();
  if (viewName === 'categories') renderCategoryView();
  if (viewName === 'folders') {
    refreshChromeFolders().then(() => renderFoldersView()).catch(() => renderFoldersView());
  }
  if (viewName === 'cleanup') renderCleanupTable();
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

async function refreshChromeFolders() {
  try {
    const res = await sendBg(MSG_TYPE.GET_CHROME_FOLDERS);
    chromeFolders = Array.isArray(res.folders) ? res.folders : [];
    populateChromeFolderSelects();
  } catch {
    chromeFolders = [];
  }
}

const collapsedFolderIds = new Set();
let folderLevelMovePending = false;
let folderMoveDraft = null;
let folderMoveUndo = null;

function populateChromeFolderSelects() {
  const optionsHtml = chromeFolders
    .map((f) => {
      const indent = '　'.repeat(Math.min(5, f.depth || 0));
      return `<option value="${escapeHtml(f.id)}" title="${escapeHtml(f.path)}">${indent}${f.depth ? '└ ' : ''}${escapeHtml(f.title)} (${f.directBookmarks})</option>`;
    })
    .join('');

  const fallback = '<option value="">（尚無可用瀏覽器資料夾）</option>';
  const html = optionsHtml || fallback;

  ['bulkFolderSelect', 'newFolderParent', 'addBmFolder', 'syncTargetParent', 'edMoveFolderSelect'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = html;
    if (prev && chromeFolders.some((f) => f.id === prev)) {
      el.value = prev;
    }
  });
}

// ============================================================
// State Synchronization
// ============================================================
async function refreshAll() {
  const [data] = await Promise.all([
    sendBg(MSG_TYPE.GET_DASHBOARD_STATE),
    refreshChromeFolders(),
  ]);
  applyFullState(data);
}

function applyFullState(data) {
  state = {
    settings: data.settings || state.settings,
    classificationRules: data.classificationRules || state.classificationRules,
    job: data.job || state.job,
    summary: data.summary || state.summary,
    records: Array.isArray(data.records) ? data.records : state.records,
  };

  if (!settingsHydrated && state.settings) {
    hydrateSettingsForm(state.settings);
    settingsHydrated = true;
  }

  renderChromeAndKpis();
  populateDropdowns();
  renderSidebarCategoryTree();

  if (currentView === 'all') renderDataGrid();
  if (currentView === 'tasks') renderTaskCenter();
  if (currentView === 'categories') renderCategoryView();
  if (currentView === 'folders') renderFoldersView();
  if (currentView === 'cleanup') renderCleanupTable();
}

function renderChromeAndKpis() {
  const s = state.summary || {};
  const job = state.job || {};
  const total = s.total || 0;
  const checked = s.checked || 0;
  const valid = s.valid || 0;
  const unknown = s.unknown || 0;
  const invalidOnly = Math.max(0, (s.invalid || 0) - unknown);
  const validRate = checked > 0 ? Math.round((valid / checked) * 100) : 0;
  const classifiedRate = total > 0 ? Math.round(((s.classified || 0) / total) * 100) : 0;
  const remainingTotal = (job.remainingPrimary || 0) + (job.remainingTimeoutRetry || 0) + (job.remainingWaf || 0);
  const isActiveRun = job.status === 'running' || job.status === 'paused';
  const displayTotal = isActiveRun && job.batchTotal > 0 ? job.batchTotal : total;
  const displayDone = isActiveRun && job.batchTotal > 0 ? Math.min(job.batchTotal, job.batchCompleted || 0) : checked;
  const pct = displayTotal > 0 ? Math.min(100, Math.round((displayDone / displayTotal) * 100)) : 0;

  // Global live banner (visible in every view while scanning/retrying/paused)
  const banner = $('liveRunBanner');
  if (banner) {
    banner.classList.toggle('hidden', !isActiveRun);
    if (isActiveRun) {
      const runName = job.runLabel || '批次檢測';
      $('liveBannerLabel').textContent = job.status === 'paused' ? `⏸ 已暫停【${runName}】` : `🔄 正在執行【${runName}】`;
      $('liveBannerCount').textContent = `${displayDone} / ${displayTotal} (${pct}%)`;
      $('liveBannerBar').style.width = `${pct}%`;
      const activeText = job.activeUrls?.length
        ? `目前檢測：${job.activeUrls[0]}`
        : `待測佇列剩餘 ${remainingTotal} 筆`;
      $('liveBannerUrl').textContent = activeText;
      $('bannerBtnPause').classList.toggle('hidden', job.status !== 'running');
      $('bannerBtnResume').classList.toggle('hidden', job.status !== 'paused');
    }
  }

  // KPI strip
  $('kpiTotal').textContent = total;
  $('kpiCheckedSub').textContent = `已檢測 ${checked} 筆 / 未測 ${s.unchecked || 0} 筆`;
  $('kpiValid').textContent = valid;
  $('kpiValidRate').textContent = `存活率 ${validRate}%`;
  $('kpiInvalid').textContent = invalidOnly;
  $('kpiUnknownSub').textContent = `防護阻擋待確認：${unknown} 筆`;
  $('kpiClassified').textContent = `${classifiedRate}%`;
  $('kpiClassifiedSub').textContent = `已分類 ${s.classified || 0} / 未分類 ${s.unclassified || 0}`;

  // Sidebar badges & live scanner
  $('badgeAll').textContent = total;
  $('badgeCleanup').textContent = (s.invalid || 0);
  const [label, cls] = JOB_LABELS[job.status] || JOB_LABELS.idle;
  $('badgeTasks').textContent = isActiveRun ? `${pct}%` : label;
  $('sidebarStatusPill').textContent = label;
  $('sidebarStatusPill').className = `pill ${cls}`;
  $('sidebarProgressText').textContent = `${displayDone} / ${displayTotal} (${pct}%)`;
  $('sidebarProgressBar').style.width = `${pct}%`;

  if (job.sourceName) {
    $('sourceSubtitle').textContent = `資料來源：${job.sourceName}（共 ${total} 筆、${job.folderCount || 0} 個資料夾）• IndexedDB 本地資料庫`;
  } else {
    $('sourceSubtitle').textContent = '全獨立本地運行 • IndexedDB 持久化資料庫';
  }

  if (job.status === 'running' && job.activeUrls?.length) {
    $('sidebarActiveUrl').textContent = `⏳ ${job.activeUrls[0]}`;
  } else if (job.status === 'paused') {
    $('sidebarActiveUrl').textContent = `尚餘 ${(job.remainingPrimary || 0) + (job.remainingTimeoutRetry || 0) + (job.remainingWaf || 0)} 筆（可續傳）`;
  } else if (job.status === 'completed') {
    $('sidebarActiveUrl').textContent = '所有書籤檢測已完成';
  } else if (total > 0) {
    $('sidebarActiveUrl').textContent = `已載入 ${total} 筆書籤，隨時可開始檢測`;
  } else {
    $('sidebarActiveUrl').textContent = '請先讀取瀏覽器書籤或匯入 HTML';
  }

  const canStart = (s.unchecked || 0) > 0 || (job.remainingPrimary || 0) > 0;
  $('sideBtnStart').classList.toggle('hidden', job.status === 'running' || job.status === 'paused');
  $('sideBtnStart').disabled = !canStart;
  $('sideBtnPause').classList.toggle('hidden', job.status !== 'running');
  $('sideBtnResume').classList.toggle('hidden', job.status !== 'paused');
}

function sortCategoryEntries(entries) {
  return [...entries].sort((a, b) => {
    if (a[0] === '未分類' && b[0] !== '未分類') return 1;
    if (b[0] === '未分類' && a[0] !== '未分類') return -1;
    return b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant');
  });
}

function renderSidebarCategoryTree() {
  const entries = sortCategoryEntries(Object.entries(state.summary?.by_category || {}));
  if (entries.length === 0) {
    $('sidebarCategoryTree').innerHTML = '<div style="padding:6px;font-size:11.5px;color:#64748b">尚未匯入資料</div>';
    return;
  }

  $('sidebarCategoryTree').innerHTML = entries
    .map(([cat, count], idx) => {
      const color = getCategoryColor(cat);
      const divider = cat === '未分類' && idx > 0 ? '<div class="tree-divider"></div>' : '';
      return `
        ${divider}
        <button class="tree-item${cat === '未分類' ? ' tree-item-unclassified' : ''}" data-tree-cat="${escapeHtml(cat)}">
          <span><span class="tree-dot" style="background:${color}"></span>${escapeHtml(cat)}</span>
          <span class="tree-count">${count}</span>
        </button>
      `;
    })
    .join('');

  $('sidebarCategoryTree').querySelectorAll('.tree-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('filterCategory').value = btn.dataset.treeCat;
      currentPage = 1;
      switchView('all');
    });
  });
}

function populateDropdowns() {
  const counts = new Map();
  for (const record of state.records) {
    for (const tag of new Set(record.tags || [])) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  const tags = [...counts].sort(([a], [b]) => a.localeCompare(b, 'zh-Hant'));
  const tagFilter = $('filterTag');
  const previousTag = tagFilter.value;
  tagFilter.replaceChildren(
    new Option('全部標籤', ''),
    new Option('沒有標籤', 'untagged'),
    ...tags.map(([tag, count]) => new Option(`#${tag} (${count})`, `tag:${tag}`)),
  );
  if ([...tagFilter.options].some((option) => option.value === previousTag)) tagFilter.value = previousTag;
  const tagList = $('bookmarkTagList');
  tagList.replaceChildren(...tags.map(([tag, count]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline btn-sm';
    button.textContent = `#${tag} (${count})`;
    button.addEventListener('click', () => {
      $('btnClearFilters').click();
      tagFilter.value = `tag:${tag}`;
      selectedIds.clear();
      switchView('all');
    });
    return button;
  }));
  if (!tags.length) tagList.textContent = '尚無書籤標籤';
  const namedSet = new Set();
  for (const r of state.classificationRules || []) {
    if (r.name && r.name !== '未分類') namedSet.add(r.name);
  }
  for (const rec of state.records || []) {
    if (rec.category && rec.category !== '未分類') namedSet.add(rec.category);
  }
  const orderedCategories = [...namedSet, '未分類'];
  const categories = new Set(orderedCategories);
  const catOptions = orderedCategories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  const prevCat = $('filterCategory').value || 'all';
  $('filterCategory').innerHTML = '<option value="all">全部分類</option>' + catOptions;
  $('filterCategory').value = categories.has(prevCat) || prevCat === 'all' ? prevCat : 'all';

  const prevExpCat = $('expCategoryFilter').value || 'all';
  $('expCategoryFilter').innerHTML = '<option value="all">全部分類</option>' + catOptions;
  $('expCategoryFilter').value = categories.has(prevExpCat) || prevExpCat === 'all' ? prevExpCat : 'all';

  const prevSyncCat = $('syncCategoryFilter')?.value || 'all';
  if ($('syncCategoryFilter')) {
    $('syncCategoryFilter').innerHTML = '<option value="all">全部分類</option>' + catOptions;
    $('syncCategoryFilter').value = categories.has(prevSyncCat) || prevSyncCat === 'all' ? prevSyncCat : 'all';
  }

  $('bulkCategorySelect').innerHTML = catOptions;
  $('categoryDatalist').innerHTML = [...categories].map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');

  const folders = new Set();
  for (const rec of state.records || []) folders.add(rec.folder_path || '未分類');
  const prevFolder = $('filterFolder').value || 'all';
  $('filterFolder').innerHTML =
    '<option value="all">全部原始資料夾</option>' +
    [...folders].sort().map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  $('filterFolder').value = folders.has(prevFolder) || prevFolder === 'all' ? prevFolder : 'all';
}

// ============================================================
// VIEW 1: ALL BOOKMARKS DATA GRID (Sort / Filter / Bulk)
// ============================================================
function getFilteredAndSortedRecords() {
  const q = ($('filterSearch').value || '').trim().toLowerCase();
  const st = $('filterStatus').value;
  const cat = $('filterCategory').value;
  const folder = $('filterFolder').value;
  const tag = $('filterTag').value;

  const filtered = (state.records || []).filter((rec) => {
    if (st === 'INVALID_ONLY' && (rec.is_valid === true || rec.check_result === CHECK_RESULT.UNCHECKED)) return false;
    if (st !== 'all' && st !== 'INVALID_ONLY' && rec.check_result !== st) return false;
    if (cat !== 'all' && (rec.category || '未分類') !== cat) return false;
    if (folder !== 'all' && (rec.folder_path || '未分類') !== folder) return false;
    if (tag === 'untagged' && rec.tags?.length) return false;
    if (tag.startsWith('tag:') && !rec.tags?.includes(tag.slice(4))) return false;

    if (q) {
      const hay = [
        rec.bookmark_title,
        rec.page_title,
        rec.original_url,
        rec.final_url,
        rec.folder_path,
        rec.category,
        rec.extracted_summary,
        rec.notes,
        ...(rec.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const va = String(a[sortField] || '').toLowerCase();
    const vb = String(b[sortField] || '').toLowerCase();
    const cmp = va.localeCompare(vb, 'zh-Hant');
    return sortDir === 'asc' ? cmp : -cmp;
  });

  return filtered;
}

function updateBulkBar() {
  $('bulkBar').classList.toggle('hidden', selectedIds.size === 0);
  $('bulkCount').textContent = `已勾選 ${selectedIds.size} 筆`;
}

function renderDataGrid() {
  const filtered = getFilteredAndSortedRecords();
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize);

  $('paginationInfo').textContent = `顯示第 ${filtered.length ? start + 1 : 0}–${Math.min(start + pageSize, filtered.length)} 筆，共 ${filtered.length} 筆（總資料庫 ${state.records.length} 筆）`;
  $('pageIndicator').textContent = `${currentPage} / ${totalPages}`;
  $('btnPrevPage').disabled = currentPage <= 1;
  $('btnNextPage').disabled = currentPage >= totalPages;

  const tbody = $('recordsTbody');
  if (pageItems.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:40px;color:#64748b">目前尚無符合條件的書籤資料，請點擊右上方「一鍵讀取瀏覽器書籤」或「匯入 bookmarks.html」。</td></tr>';
    $('chkSelectAll').checked = false;
    updateBulkBar();
    return;
  }

  tbody.innerHTML = pageItems
    .map((rec) => {
      const meta = CHECK_RESULT_META[rec.check_result] || CHECK_RESULT_META.UNCHECKED;
      const catColor = getCategoryColor(rec.category || '未分類');
      const href = rec.is_valid === true ? (rec.final_url || rec.original_url) : rec.original_url;
      const checked = selectedIds.has(rec.id) ? 'checked' : '';
      const tagsHtml = (rec.tags || []).length
        ? `<div class="cell-tags">${rec.tags.map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`).join('')}</div>`
        : '';
      const notesHtml = rec.notes ? `<div class="cell-notes">📝 ${escapeHtml(rec.notes)}</div>` : '';
      const timeStr = rec.checked_at ? rec.checked_at.replace('T', ' ').replace('Z', '') : '尚未檢測';

      return `
        <tr>
          <td class="col-check"><input type="checkbox" class="row-chk" data-id="${escapeHtml(rec.id)}" ${checked} /></td>
          <td class="col-main">
            <a class="cell-title" href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(rec.bookmark_title)}</a>
            <div class="cell-url">${escapeHtml(rec.original_url)}</div>
            ${rec.extracted_summary ? `<div class="cell-summary">${escapeHtml(rec.extracted_summary)}</div>` : ''}
            ${notesHtml}
          </td>
          <td class="col-folder"><span class="muted">${escapeHtml(rec.folder_path || '未分類')}</span></td>
          <td class="col-cat">
            <span class="cat-pill" style="background:${catColor}1a;color:${catColor}">${escapeHtml(rec.category || '未分類')}</span>
            ${tagsHtml}
          </td>
          <td class="col-status">
            <span class="status-pill" style="background:${meta.color}1a;color:${meta.color}" title="${escapeHtml(meta.hint)} (${escapeHtml(rec.check_result)})">${meta.badge} ${escapeHtml(meta.label)}</span>
            <div class="muted" style="margin-top:3px">HTTP ${rec.http_status || 0}</div>
          </td>
          <td class="col-time"><span class="muted">${escapeHtml(timeStr)}</span></td>
          <td class="col-actions">
            <div class="row-actions">
              <button class="btn btn-outline btn-sm btn-edit" data-id="${escapeHtml(rec.id)}">編輯</button>
              <button class="btn btn-ghost btn-sm btn-recheck" data-id="${escapeHtml(rec.id)}" title="重新檢測">🔄</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  $('chkSelectAll').checked = pageItems.every((r) => selectedIds.has(r.id));
  updateBulkBar();

  tbody.querySelectorAll('.row-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) selectedIds.add(chk.dataset.id);
      else selectedIds.delete(chk.dataset.id);
      updateBulkBar();
    });
  });

  tbody.querySelectorAll('.btn-edit').forEach((btn) => {
    btn.addEventListener('click', () => openDrawer(btn.dataset.id));
  });

  tbody.querySelectorAll('.btn-recheck').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids: [btn.dataset.id] });
        showToast('已加入重新檢測佇列');
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// Column Sorting
document.querySelectorAll('.sortable').forEach((th) => {
  th.addEventListener('click', () => {
    const field = th.dataset.sort;
    if (sortField === field) {
      sortDir = sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      sortField = field;
      sortDir = 'asc';
    }
    sendBg(MSG_TYPE.SAVE_SETTINGS, { uiSortField: sortField, uiSortDir: sortDir }).catch(() => {});
    renderDataGrid();
  });
});

['filterSearch', 'filterStatus', 'filterCategory', 'filterFolder', 'filterTag'].forEach((id) => {
  $(id).addEventListener('input', () => { currentPage = 1; renderDataGrid(); });
  $(id).addEventListener('change', () => { currentPage = 1; renderDataGrid(); });
});

$('btnClearFilters').addEventListener('click', () => {
  $('filterSearch').value = '';
  $('filterStatus').value = 'all';
  $('filterCategory').value = 'all';
  $('filterFolder').value = 'all';
  $('filterTag').value = '';
  currentPage = 1;
  renderDataGrid();
});

$('pageSizeSelect').addEventListener('change', (e) => {
  pageSize = Number(e.target.value) || 50;
  currentPage = 1;
  sendBg(MSG_TYPE.SAVE_SETTINGS, { uiPageSize: pageSize }).catch(() => {});
  renderDataGrid();
});
$('btnPrevPage').addEventListener('click', () => { if (currentPage > 1) { currentPage--; renderDataGrid(); } });
$('btnNextPage').addEventListener('click', () => { currentPage++; renderDataGrid(); });

$('chkSelectAll').addEventListener('change', (e) => {
  const filtered = getFilteredAndSortedRecords();
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  for (const item of pageItems) {
    if (e.target.checked) selectedIds.add(item.id);
    else selectedIds.delete(item.id);
  }
  renderDataGrid();
});

$('btnSelectFiltered').addEventListener('click', () => {
  selectedIds = new Set(getFilteredAndSortedRecords().map(({ id }) => id));
  renderDataGrid();
});

$('btnClearSelection').addEventListener('click', () => {
  selectedIds.clear();
  renderDataGrid();
});

$('btnBulkTags').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const ids = [...selectedIds];
  const mode = $('bulkTagMode').value;
  const tags = [...new Set($('bulkTags').value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
  if (!ids.length) return;
  if (!tags.length && mode !== 'replaceTags') {
    showToast('請輸入至少一個標籤');
    return;
  }
  const action = $('bulkTagMode').selectedOptions[0].textContent;
  if (!confirm(`對已勾選的 ${ids.length} 筆書籤套用「${action}」？\n${tags.join('、') || '將清空這些書籤的所有標籤'}`)) return;
  button.disabled = true;
  try {
    const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch: { [mode]: tags } });
    for (const id of ids) selectedIds.delete(id);
    applyFullState(data);
    showToast(`已處理 ${data.updated} 筆書籤的標籤`);
  } catch (error) {
    showToast(`標籤更新失敗：${error.message}`);
  } finally {
    button.disabled = false;
  }
});

$('btnBulkCategory').addEventListener('click', async () => {
  const ids = [...selectedIds];
  const category = $('bulkCategorySelect').value;
  if (!ids.length) return;
  const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch: { category } });
  selectedIds.clear();
  applyFullState(data);
  showToast(`已將 ${data.updated} 筆書籤修改為「${category}」`);
});

$('btnBulkMoveFolder').addEventListener('click', async () => {
  const ids = [...selectedIds];
  const targetFolderId = $('bulkFolderSelect').value;
  if (!ids.length) return;
  if (!targetFolderId) return showToast('請先選擇目標瀏覽器資料夾');
  try {
    const data = await sendBg(MSG_TYPE.MOVE_RECORDS_TO_FOLDER, { ids, targetFolderId });
    chromeFolders = data.folders || chromeFolders;
    populateChromeFolderSelects();
    selectedIds.clear();
    applyFullState(data);
    showToast(`已完成：移動 ${data.movedCount} 筆、新建寫入 ${data.createdCount} 筆至瀏覽器書籤`);
  } catch (err) {
    showToast(`移動失敗：${err.message}`);
  }
});

$('btnBulkRecheck').addEventListener('click', async () => {
  const ids = [...selectedIds];
  if (!ids.length) return;
  await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids });
  selectedIds.clear();
  updateBulkBar();
  showToast(`已將 ${ids.length} 筆書籤加入重新檢測佇列`);
});

$('btnBulkExport').addEventListener('click', () => {
  const chosen = state.records.filter((r) => selectedIds.has(r.id));
  if (!chosen.length) return;
  const md = exportToMarkdownString(chosen, { groupBy: 'category' });
  downloadFile(md, 'text/markdown;charset=utf-8', `bookmarks-selected-${chosen.length}.md`);
  showToast(`已匯出勾選的 ${chosen.length} 筆書籤為 Markdown`);
});

$('btnBulkDelete').addEventListener('click', async () => {
  const ids = [...selectedIds];
  if (!ids.length) return;
  if (!confirm(`確定要從本機資料庫刪除勾選的 ${ids.length} 筆書籤嗎？`)) return;
  const data = await sendBg(MSG_TYPE.DELETE_RECORDS, { ids });
  selectedIds.clear();
  applyFullState(data);
  showToast(`已刪除 ${data.deleted} 筆書籤`);
});

// ============================================================
// VIEW 2: SCAN TASK CENTER
// ============================================================
function renderTaskCenter() {
  const job = state.job || {};
  const s = state.summary || {};
  const total = s.total || 0;
  const checked = s.checked || 0;
  const isActiveRun = job.status === 'running' || job.status === 'paused';
  const displayTotal = isActiveRun && job.batchTotal > 0 ? job.batchTotal : total;
  const displayDone = isActiveRun && job.batchTotal > 0 ? Math.min(job.batchTotal, job.batchCompleted || 0) : checked;
  const pct = displayTotal > 0 ? Math.min(100, Math.round((displayDone / displayTotal) * 100)) : 0;

  const [label, cls] = JOB_LABELS[job.status] || JOB_LABELS.idle;
  $('taskStatusPill').textContent = label;
  $('taskStatusPill').className = `pill ${cls}`;
  const runTitle = isActiveRun ? `【${job.runLabel || '批次檢測'}】` : '';
  $('taskProgressLabel').textContent = `${runTitle}${displayDone} / ${displayTotal} 已檢測（${pct}%）`;
  $('taskProgressBar').style.width = `${pct}%`;
  $('taskQueueBreakdown').textContent = `待測主佇列：${job.remainingPrimary || 0} ｜ 逾時重試佇列：${job.remainingTimeoutRetry || 0} ｜ WAF 背景分頁佇列：${job.remainingWaf || 0}`;

  if (job.activeUrls?.length) {
    $('taskActiveList').innerHTML = job.activeUrls.map((u) => `<div>⏳ ${escapeHtml(u)}</div>`).join('');
  } else {
    $('taskActiveList').innerHTML = '<div class="muted">目前無進行中的網路請求</div>';
  }

  const canStart = (s.unchecked || 0) > 0 || (job.remainingPrimary || 0) > 0;
  $('taskBtnStart').classList.toggle('hidden', job.status === 'running' || job.status === 'paused');
  $('taskBtnStart').disabled = !canStart;
  $('taskBtnPause').classList.toggle('hidden', job.status !== 'running');
  $('taskBtnResume').classList.toggle('hidden', job.status !== 'paused');
  $('taskBtnRetryTimeouts').disabled = (s.by_status?.[CHECK_RESULT.TIMEOUT] || 0) === 0;

  // 8-state bar chart
  const byStatus = s.by_status || {};
  $('statusChart').innerHTML = SCAN_STATUS_LIST.map((key) => {
    const count = byStatus[key] || 0;
    const barPct = total > 0 ? Math.round((count / total) * 100) : 0;
    const meta = CHECK_RESULT_META[key];
    return `
      <div class="bar-row" data-jump-status="${key}" title="${escapeHtml(meta.hint)} (${key})">
        <div class="bar-label">${meta.badge} ${escapeHtml(meta.label)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${barPct}%;background:${meta.color}"></div></div>
        <div class="bar-val">${count}</div>
      </div>
    `;
  }).join('');

  $('statusChart').querySelectorAll('.bar-row').forEach((row) => {
    row.addEventListener('click', () => {
      $('filterStatus').value = row.dataset.jumpStatus;
      currentPage = 1;
      switchView('all');
    });
  });
}

// ============================================================
// VIEW 3: CATEGORY & TAG MANAGEMENT
// ============================================================
function renderCategoryView() {
  const total = state.summary?.total || 0;
  const entries = sortCategoryEntries(Object.entries(state.summary?.by_category || {}));

  if (entries.length === 0) {
    $('categoryChart').innerHTML = '<div class="muted">尚無書籤資料</div>';
  } else {
    $('categoryChart').innerHTML = entries
      .map(([cat, count]) => {
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        const color = getCategoryColor(cat);
        return `
          <div class="bar-row" data-jump-cat="${escapeHtml(cat)}">
            <div class="bar-label">${escapeHtml(cat)}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${color}"></div></div>
            <div class="bar-val">${count}</div>
          </div>
        `;
      })
      .join('');

    $('categoryChart').querySelectorAll('.bar-row').forEach((row) => {
      row.addEventListener('click', () => {
        $('filterCategory').value = row.dataset.jumpCat;
        currentPage = 1;
        switchView('all');
      });
    });
  }

  const rules = state.classificationRules || [];
  $('rulesList').innerHTML = rules
    .map(
      (r, idx) => `
      <div class="rule-row" data-idx="${idx}">
        <input type="checkbox" class="rule-enabled" ${r.enabled !== false ? 'checked' : ''} />
        <input type="color" class="color-picker rule-color" value="${escapeHtml(r.color || '#2563eb')}" />
        <input type="text" class="input rule-name" value="${escapeHtml(r.name)}" />
        <input type="text" class="input rule-keywords" value="${escapeHtml((r.keywords || []).join(', '))}" />
        <div style="display:flex;gap:6px">
          <button class="btn btn-secondary btn-sm btn-save-rule">儲存</button>
          <button class="btn btn-danger-outline btn-sm btn-del-rule">刪除</button>
        </div>
      </div>
    `
    )
    .join('');

  $('rulesList').querySelectorAll('.rule-row').forEach((row) => {
    const idx = Number(row.dataset.idx);
    row.querySelector('.btn-save-rule').addEventListener('click', async () => {
      const updated = state.classificationRules.map((item, i) =>
        i !== idx
          ? item
          : {
              ...item,
              enabled: row.querySelector('.rule-enabled').checked,
              color: row.querySelector('.rule-color').value,
              name: row.querySelector('.rule-name').value.trim() || item.name,
              keywords: row
                .querySelector('.rule-keywords')
                .value.split(/[,，]/)
                .map((k) => k.trim())
                .filter(Boolean),
            }
      );
      await sendBg(MSG_TYPE.SAVE_CLASSIFICATION_RULES, { rules: updated });
      await refreshAll();
      showToast('已儲存分類規則');
    });

    row.querySelector('.btn-del-rule').addEventListener('click', async () => {
      const updated = state.classificationRules.filter((_, i) => i !== idx);
      await sendBg(MSG_TYPE.SAVE_CLASSIFICATION_RULES, { rules: updated });
      await refreshAll();
      showToast('已刪除分類規則');
    });
  });
}

$('btnAddRule').addEventListener('click', async () => {
  const name = $('newRuleName').value.trim();
  const color = $('newRuleColor').value;
  const keywords = $('newRuleKeywords').value.split(/[,，]/).map((k) => k.trim()).filter(Boolean);
  if (!name || keywords.length === 0) {
    showToast('請輸入分類名稱與關鍵字');
    return;
  }
  const next = [...state.classificationRules, { id: `rule_${Date.now()}`, name, color, enabled: true, keywords }];
  await sendBg(MSG_TYPE.SAVE_CLASSIFICATION_RULES, { rules: next });
  $('newRuleName').value = '';
  $('newRuleKeywords').value = '';
  await refreshAll();
  showToast(`已新增分類規則「${name}」`);
});

$('btnAutoClassify').addEventListener('click', async () => {
  const data = await sendBg(MSG_TYPE.RUN_AUTO_CLASSIFY, { forceOverwrite: false });
  applyFullState(data);
  showToast('已完成規則自動分類（保留手動調整項目）');
});

$('btnAutoClassifyForce').addEventListener('click', async () => {
  const data = await sendBg(MSG_TYPE.RUN_AUTO_CLASSIFY, { forceOverwrite: true });
  applyFullState(data);
  showToast('已強制套用規則重新分類所有書籤');
});

$('btnAiClassify').addEventListener('click', async () => {
  const btn = $('btnAiClassify');
  btn.disabled = true;
  btn.textContent = '🤖 AI 分析中...';
  try {
    const data = await sendBg(MSG_TYPE.RUN_AI_CLASSIFY, { batchLimit: 20 });
    applyFullState(data);
    showToast(`AI 已完成 ${data.classifiedCount} 筆書籤分類與標籤標註`);
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '🤖 AI 輔助分類（有效且未分類）';
  }
});

$('btnResetDefaultRules').addEventListener('click', async () => {
  const defaults = DEFAULT_CLASSIFICATION_RULES.map((r) => ({ ...r, keywords: [...r.keywords] }));
  await sendBg(MSG_TYPE.SAVE_CLASSIFICATION_RULES, { rules: defaults });
  await refreshAll();
  showToast('已恢復內建預設規則');
});

// ============================================================
// VIEW 3.5: CHROME FOLDER MANAGER & TWO-WAY SYNC
// ============================================================
function updateSyncPreview() {
  const filterMode = $('syncFilterMode')?.value || 'valid';
  const categoryFilter = $('syncCategoryFilter')?.value || 'all';
  const groupBy = $('syncGroupBy')?.value || 'category';
  const targets = filterItems(state.records || [], filterMode, categoryFilter);

  const uniqueGroups = new Set(
    targets.map((r) => (groupBy === 'folder' ? (r.folder_path || '未分類') : (r.category || '未分類')))
  );
  const newRoot = ($('syncNewRootName')?.value || '').trim();
  const rootNote = newRoot ? `（建立於「${newRoot}」資料夾內）` : '（直接建立於所選目標資料夾下）';
  if ($('syncPreviewBox')) {
    $('syncPreviewBox').textContent = `預計處理：${targets.length} 筆書籤，對應 ${uniqueGroups.size} 個子分類資料夾 ${rootNote}`;
  }
}

function renderFolderMoveControls() {
  $('stageFolderMoves').disabled = folderLevelMovePending || Boolean(folderMoveDraft);
  $('saveFolderMove').disabled = folderLevelMovePending || !folderMoveDraft;
  $('cancelFolderMove').disabled = folderLevelMovePending || !folderMoveDraft;
  $('undoFolderMove').disabled = folderLevelMovePending || Boolean(folderMoveDraft) || !folderMoveUndo;
  $('folderMovePreview').textContent = folderMoveDraft?.preview || '';
}

async function executeFolderMove(move, undo = false) {
  if (folderLevelMovePending) return;
  folderLevelMovePending = true;
  renderFolderMoveControls();
  try {
    const data = await sendBg(MSG_TYPE.MOVE_CHROME_FOLDER, move);
    folderMoveDraft = null;
    folderMoveUndo = undo ? null : data.undoMove;
    chromeFolders = data.folders || chromeFolders;
    collapsedFolderIds.delete(move.targetParentId);
    applyFullState(data);
    showToast(undo ? '已復原上次資料夾移動' : '資料夾已移動並同步更新路徑');
  } catch (err) {
    showToast(`移動失敗：${err.message}`);
  } finally {
    folderLevelMovePending = false;
    renderFolderMoveControls();
  }
}

function requestFolderMove(folderId, targetParentId, anchor = null) {
  if (folderLevelMovePending || folderMoveDraft) {
    showToast('請先儲存或取消目前的移動預覽');
    return;
  }
  const source = chromeFolders.find((folder) => folder.id === folderId);
  const target = chromeFolders.find((folder) => folder.id === targetParentId);
  if (!source || !target || (!anchor && source.parentId === target.id)) return;
  let ancestor = target;
  while (ancestor) {
    if (ancestor.id === folderId) {
      showToast('不能移到自己或子資料夾內');
      return;
    }
    ancestor = chromeFolders.find((folder) => folder.id === ancestor.parentId);
  }
  const move = { folderId, targetParentId, expectedParentId: source.parentId, expectedIndex: source.index };
  if (anchor) {
    move.anchorId = anchor.folder.id;
    move.afterAnchor = anchor.after;
  }
  if (!$('stageFolderMoves').checked) {
    executeFolderMove(move);
    return;
  }
  const destination = anchor
    ? `「${anchor.folder.title}」${anchor.after ? '下方' : '上方'}`
    : `${target.path} / ${source.title}`;
  folderMoveDraft = { move, preview: `待儲存：${source.path} → ${destination}` };
  collapsedFolderIds.delete(targetParentId);
  renderFoldersView();
  renderFolderMoveControls();
}

$('stageFolderMoves').checked = localStorage.getItem('stageFolderMoves') !== 'false';
$('stageFolderMoves').addEventListener('change', (event) => {
  localStorage.setItem('stageFolderMoves', String(event.target.checked));
});
$('saveFolderMove').addEventListener('click', () => executeFolderMove(folderMoveDraft.move));
$('cancelFolderMove').addEventListener('click', () => {
  folderMoveDraft = null;
  renderFoldersView();
  renderFolderMoveControls();
});
$('undoFolderMove').addEventListener('click', () => executeFolderMove(folderMoveUndo, true));

const folderList = $('chromeFolderTreeList');
let folderPickerSource;

function renderFolderPicker() {
  const query = $('folderPickerSearch').value.trim().toLowerCase();
  const excluded = new Set([folderPickerSource.id]);
  const choices = [];
  for (const folder of chromeFolders) {
    if (excluded.has(folder.id) || excluded.has(folder.parentId)) {
      excluded.add(folder.id);
      continue;
    }
    if (folder.id === folderPickerSource.parentId || !folder.path.toLowerCase().includes(query)) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline';
    button.style.justifyContent = 'flex-start';
    button.style.paddingInlineStart = `${12 + (query ? 0 : Math.min(folder.depth, 8) * 16)}px`;
    button.textContent = `📁 ${query ? folder.path : folder.title}`;
    button.title = folder.path;
    button.addEventListener('click', () => {
      $('folderPicker').close();
      requestFolderMove(folderPickerSource.id, folder.id);
    });
    choices.push(button);
  }
  $('folderPickerList').replaceChildren(...choices);
  if (!choices.length) $('folderPickerList').textContent = '找不到可移入的資料夾';
}

$('folderPickerSearch').addEventListener('input', renderFolderPicker);
let draggedFolder = null;
let dropRow = null;

function clearFolderDropMarker() {
  dropRow?.classList.remove('folder-drop-before', 'folder-drop-after');
  dropRow = null;
}

folderList.addEventListener('dragstart', (event) => {
  const handle = event.target.closest('.folder-drag-handle');
  if (!handle || folderMoveDraft || folderLevelMovePending) {
    event.preventDefault();
    return;
  }
  draggedFolder = chromeFolders.find((folder) => folder.id === handle.closest('[data-folder-row]').dataset.folderRow);
  if (!draggedFolder) return;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', draggedFolder.id);
});

function getFolderDropTarget(event) {
  const row = event.target.closest('[data-folder-row]');
  const folder = chromeFolders.find((item) => item.id === row?.dataset.folderRow);
  if (!draggedFolder || !folder || folder.id === draggedFolder.id || folder.parentId !== draggedFolder.parentId) return null;
  const bounds = row.getBoundingClientRect();
  return { row, folder, after: event.clientY > bounds.top + bounds.height / 2 };
}

folderList.addEventListener('dragover', (event) => {
  clearFolderDropMarker();
  const target = getFolderDropTarget(event);
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  dropRow = target.row;
  dropRow.classList.add(target.after ? 'folder-drop-after' : 'folder-drop-before');
});

folderList.addEventListener('drop', (event) => {
  const target = getFolderDropTarget(event);
  clearFolderDropMarker();
  if (!target) return;
  event.preventDefault();
  requestFolderMove(draggedFolder.id, draggedFolder.parentId, target);
  draggedFolder = null;
});

folderList.addEventListener('dragend', () => {
  draggedFolder = null;
  clearFolderDropMarker();
});

function previewFolderOrder() {
  if (!folderMoveDraft) return chromeFolders;
  const { folderId, targetParentId, anchorId, afterAnchor } = folderMoveDraft.move;
  const source = chromeFolders.find((folder) => folder.id === folderId);
  const target = chromeFolders.find((folder) => folder.id === targetParentId);
  if (!source || !target) return chromeFolders;

  const children = new Map();
  for (const folder of chromeFolders) {
    if (folder.id === folderId) continue;
    if (!children.has(folder.parentId)) children.set(folder.parentId, []);
    children.get(folder.parentId).push(folder);
  }
  const siblings = children.get(targetParentId) || [];
  const anchorIndex = siblings.findIndex((folder) => folder.id === anchorId);
  if (anchorId && anchorIndex < 0) return chromeFolders;
  siblings.splice(anchorId ? anchorIndex + Number(afterAnchor) : siblings.length, 0, {
    ...source,
    parentId: targetParentId,
  });
  children.set(targetParentId, siblings);

  const ordered = [];
  function walk(parentId, depth) {
    for (const folder of children.get(parentId) || []) {
      ordered.push({ ...folder, depth, directSubfolders: children.get(folder.id)?.length || 0 });
      walk(folder.id, depth + 1);
    }
  }
  walk('0', 0);
  return ordered.length === chromeFolders.length ? ordered : chromeFolders;
}

function renderFoldersView() {
  populateChromeFolderSelects();
  updateSyncPreview();

  const container = $('chromeFolderTreeList');
  if (!container) return;

  if (chromeFolders.length === 0) {
    container.innerHTML = '<div class="muted">無法讀取瀏覽器資料夾，請點擊重新整理。</div>';
    return;
  }

  const displayFolders = previewFolderOrder();
  const foldersById = new Map(displayFolders.map((folder) => [folder.id, folder]));
  const previousSiblingByParent = new Map();
  const hiddenIds = new Set();
  container.innerHTML = displayFolders
    .map((f) => {
      const previousSibling = previousSiblingByParent.get(f.parentId);
      previousSiblingByParent.set(f.parentId, f);
      if (hiddenIds.has(f.parentId) || collapsedFolderIds.has(f.parentId)) {
        hiddenIds.add(f.id);
        return '';
      }
      const grandparent = foldersById.get(foldersById.get(f.parentId)?.parentId);
      const expanded = !collapsedFolderIds.has(f.id);
      const padLeft = 10 + Math.min(10, f.depth || 0) * 20;
      const levelButton = (direction, target, label) => `
        <button type="button" class="btn btn-outline btn-sm btn-fld-level"
          data-id="${escapeHtml(f.id)}" data-direction="${direction}" data-target="${escapeHtml(target?.id || '')}"
          aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" ${target ? '' : 'disabled'}>${direction}</button>
      `;
      const actionsHtml = f.isSystem
        ? '<span class="sys-badge">🔒 系統根目錄</span>'
        : `
          ${levelButton('←', grandparent, grandparent ? `升一層到「${grandparent.path}」` : '已在最高可移動層級')}
          ${levelButton('→', previousSibling, previousSibling ? `降一層到「${previousSibling.path}」` : '上方沒有同層資料夾')}
          <button class="btn btn-outline btn-sm btn-fld-rename" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}">改名</button>
          <button class="btn btn-outline btn-sm btn-fld-move" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}">移動</button>
          <button class="btn btn-danger-outline btn-sm btn-fld-delete" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}" data-count="${f.directBookmarks + f.directSubfolders}">刪除</button>
        `;

      return `
        <div class="folder-tree-row${folderMoveDraft?.move.folderId === f.id ? ' folder-row-preview' : ''}" tabindex="0" data-folder-row="${escapeHtml(f.id)}"
          title="${escapeHtml(f.path)}" style="padding-left:${padLeft}px">
          <div class="folder-tree-info">
            <div class="folder-tree-title">
              ${f.directSubfolders ? `<button type="button" class="btn btn-outline btn-xs btn-fld-toggle"
                data-id="${escapeHtml(f.id)}" aria-expanded="${expanded}"
                aria-label="${expanded ? '收合' : '展開'} ${escapeHtml(f.title)}">${expanded ? '▾' : '▸'}</button>` : '<span class="folder-tree-spacer"></span>'}
              📁 ${escapeHtml(f.title)}
            </div>
            <div class="muted">${f.directBookmarks} 筆書籤 / ${f.directSubfolders} 個子資料夾</div>
          </div>
          <div class="folder-tree-actions">
            ${f.isSystem ? '' : '<span class="folder-drag-handle" draggable="true" title="按住並拖曳以調整同層順序">⠿</span>'}
            ${actionsHtml}
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-fld-toggle').forEach((button) => {
    button.addEventListener('click', () => {
      const { id } = button.dataset;
      if (!collapsedFolderIds.delete(id)) collapsedFolderIds.add(id);
      renderFoldersView();
      [...container.querySelectorAll('.btn-fld-toggle')]
        .find((element) => element.dataset.id === id)?.focus();
    });
  });
  container.querySelectorAll('.btn-fld-level').forEach((button) => {
    button.addEventListener('click', () => requestFolderMove(button.dataset.id, button.dataset.target));
  });
  container.querySelectorAll('[data-folder-row]').forEach((row) => {
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const direction = { ArrowLeft: '←', ArrowRight: '→' }[event.key];
      if (!direction) return;
      const button = row.querySelector(`[data-direction="${direction}"]:enabled`);
      if (!button) return;
      event.preventDefault();
      requestFolderMove(button.dataset.id, button.dataset.target);
    });
  });

  container.querySelectorAll('.btn-fld-rename').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextTitle = prompt('請輸入新的資料夾名稱：', btn.dataset.title);
      if (!nextTitle || nextTitle.trim() === btn.dataset.title) return;
      try {
        const data = await sendBg(MSG_TYPE.RENAME_CHROME_FOLDER, { folderId: btn.dataset.id, title: nextTitle.trim() });
        chromeFolders = data.folders || chromeFolders;
        applyFullState(data);
        showToast(`資料夾已改名為「${nextTitle.trim()}」`);
      } catch (err) {
        showToast(`改名失敗：${err.message}`);
      }
    });
  });

  container.querySelectorAll('.btn-fld-move').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (folderMoveDraft || folderLevelMovePending) {
        showToast('請先儲存或取消目前的移動預覽');
        return;
      }
      folderPickerSource = chromeFolders.find((folder) => folder.id === btn.dataset.id);
      if (!folderPickerSource) return;
      $('folderPickerTitle').textContent = `將「${folderPickerSource.title}」移到哪裡？`;
      $('folderPickerSearch').value = '';
      renderFolderPicker();
      $('folderPicker').showModal();
    });
  });

  container.querySelectorAll('.btn-fld-delete').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const childCount = Number(btn.dataset.count) || 0;
      const warn = childCount > 0 ? `（內含 ${childCount} 個子項目將一併從瀏覽器刪除！）` : '';
      if (!confirm(`確定要從瀏覽器永久刪除資料夾「${btn.dataset.title}」嗎？${warn}`)) return;
      try {
        const data = await sendBg(MSG_TYPE.DELETE_CHROME_FOLDER, { folderId: btn.dataset.id });
        chromeFolders = data.folders || [];
        renderFoldersView();
        showToast(`已刪除資料夾「${btn.dataset.title}」`);
      } catch (err) {
        showToast(`刪除失敗：${err.message}`);
      }
    });
  });
}

$('btnRefreshFolders').addEventListener('click', async () => {
  await refreshChromeFolders();
  renderFoldersView();
  showToast('已重新整理瀏覽器資料夾樹');
});

$('btnCreateFolder').addEventListener('click', async () => {
  const parentId = $('newFolderParent').value;
  const title = $('newFolderTitle').value.trim();
  if (!title) return showToast('請輸入新資料夾名稱');
  try {
    const data = await sendBg(MSG_TYPE.CREATE_CHROME_FOLDER, { parentId, title });
    chromeFolders = data.folders || [];
    $('newFolderTitle').value = '';
    renderFoldersView();
    showToast(`已建立瀏覽器資料夾「${title}」`);
  } catch (err) {
    showToast(`建立失敗：${err.message}`);
  }
});

$('btnCreateBookmark').addEventListener('click', async () => {
  const parentId = $('addBmFolder').value;
  const title = $('addBmTitle').value.trim();
  const url = $('addBmUrl').value.trim();
  const category = $('addBmCategory').value.trim();
  if (!url) return showToast('請輸入書籤網址');
  try {
    const data = await sendBg(MSG_TYPE.CREATE_BOOKMARK, { parentId, title, url, category });
    chromeFolders = data.folders || chromeFolders;
    $('addBmTitle').value = '';
    $('addBmUrl').value = '';
    $('addBmCategory').value = '';
    applyFullState(data);
    showToast('已新增書籤並同步寫入瀏覽器');
  } catch (err) {
    showToast(`新增失敗：${err.message}`);
  }
});

['syncFilterMode', 'syncCategoryFilter', 'syncGroupBy', 'syncNewRootName'].forEach((id) => {
  $(id).addEventListener('change', updateSyncPreview);
  $(id).addEventListener('input', updateSyncPreview);
});

$('btnRunSyncToChrome').addEventListener('click', async () => {
  const targetParentId = $('syncTargetParent').value;
  const newRootFolderName = $('syncNewRootName').value.trim();
  const filterMode = $('syncFilterMode').value;
  const categoryFilter = $('syncCategoryFilter').value;
  const groupBy = $('syncGroupBy').value;
  const actionMode = $('syncActionMode').value;

  const targets = filterItems(state.records || [], filterMode, categoryFilter);
  if (targets.length === 0) return showToast('沒有符合條件的書籤可寫回瀏覽器');

  const modeDesc = actionMode === 'copy_new' ? '複製建立（保留原書籤不動）' : '移動現有書籤並補建外部匯入書籤';
  if (!confirm(`即將把 ${targets.length} 筆書籤以「${modeDesc}」寫回瀏覽器書籤，確定執行嗎？`)) return;

  const btn = $('btnRunSyncToChrome');
  btn.disabled = true;
  btn.textContent = '⏳ 正在寫回瀏覽器書籤...';
  try {
    const data = await sendBg(MSG_TYPE.SYNC_TO_CHROME_BOOKMARKS, {
      targetParentId,
      newRootFolderName,
      filterMode,
      categoryFilter,
      groupBy,
      actionMode,
    });
    chromeFolders = data.folders || chromeFolders;
    applyFullState(data);
    showToast(`寫回完成！新建 ${data.createdFolders} 個資料夾、移動 ${data.movedCount} 筆、新建 ${data.createdBookmarks} 筆書籤`);
  } catch (err) {
    showToast(`寫回失敗：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🚀 立即寫回瀏覽器書籤';
  }
});

// ============================================================
// VIEW 4: DEAD LINK CLEANUP ZONE
// ============================================================
function getCleanupRecords() {
  return (state.records || []).filter((r) => {
    if (r.check_result === CHECK_RESULT.VALID || r.check_result === CHECK_RESULT.UNCHECKED) return false;
    if (cleanupFilter !== 'ALL_BAD' && r.check_result !== cleanupFilter) return false;
    return true;
  });
}

function renderCleanupTable() {
  const items = getCleanupRecords();
  const tbody = $('cleanupTbody');

  if (items.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:36px;color:#64748b">目前此篩選條件下無任何失效或異常連結 🎉</td></tr>';
    $('chkCleanupAll').checked = false;
    return;
  }

  tbody.innerHTML = items
    .map((rec) => {
      const meta = CHECK_RESULT_META[rec.check_result] || CHECK_RESULT_META.DEAD_UNREACHABLE;
      const checked = cleanupSelectedIds.has(rec.id) ? 'checked' : '';
      const srcBadge = rec.source === 'chrome_bookmarks' ? '🌐 瀏覽器書籤' : '📂 HTML 匯入';
      const wbLink = rec.wayback_fallback_url
        ? `<div style="margin-top:4px"><a href="${escapeHtml(rec.wayback_fallback_url)}" target="_blank" rel="noopener" style="color:#7c3aed;font-size:12px">🕰️ Wayback Machine 歷史快照存檔</a></div>`
        : '';

      return `
        <tr>
          <td class="col-check"><input type="checkbox" class="cleanup-chk" data-id="${escapeHtml(rec.id)}" ${checked} /></td>
          <td class="col-main">
            <a class="cell-title" href="${escapeHtml(rec.original_url)}" target="_blank" rel="noopener">${escapeHtml(rec.bookmark_title)}</a>
            <div class="cell-url">${escapeHtml(rec.original_url)}</div>
            ${wbLink}
            ${rec.extracted_summary ? `<div class="cell-summary">${escapeHtml(rec.extracted_summary)}</div>` : ''}
          </td>
          <td class="col-folder">
            <div class="muted">${srcBadge}</div>
            <div class="muted" style="margin-top:2px">📁 ${escapeHtml(rec.folder_path)}</div>
          </td>
          <td class="col-status">
            <span class="status-pill" style="background:${meta.color}1a;color:${meta.color}" title="${escapeHtml(meta.hint)} (${escapeHtml(rec.check_result)})">${meta.badge} ${escapeHtml(meta.label)}</span>
            <div class="muted" style="margin-top:3px">${escapeHtml(meta.hint)}</div>
          </td>
          <td class="col-actions">
            <div class="row-actions">
              <button class="btn btn-outline btn-sm btn-cl-edit" data-id="${escapeHtml(rec.id)}">檢視</button>
              <button class="btn btn-ghost btn-sm btn-cl-recheck" data-id="${escapeHtml(rec.id)}" title="重新檢測">🔄</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  $('chkCleanupAll').checked = items.length > 0 && items.every((r) => cleanupSelectedIds.has(r.id));

  tbody.querySelectorAll('.cleanup-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) cleanupSelectedIds.add(chk.dataset.id);
      else cleanupSelectedIds.delete(chk.dataset.id);
    });
  });
  tbody.querySelectorAll('.btn-cl-edit').forEach((btn) => btn.addEventListener('click', () => openDrawer(btn.dataset.id)));
  tbody.querySelectorAll('.btn-cl-recheck').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids: [btn.dataset.id] });
      showToast('已加入重新檢測佇列');
    })
  );
}

$('cleanupSubFilters').querySelectorAll('.filter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    cleanupFilter = chip.dataset.cleanupFilter;
    $('cleanupSubFilters').querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
    cleanupSelectedIds.clear();
    renderCleanupTable();
  });
});

$('chkCleanupAll').addEventListener('change', (e) => {
  for (const item of getCleanupRecords()) {
    if (e.target.checked) cleanupSelectedIds.add(item.id);
    else cleanupSelectedIds.delete(item.id);
  }
  renderCleanupTable();
});

async function triggerRetryTimeouts() {
  try {
    const res = await sendBg(MSG_TYPE.RETRY_TIMEOUTS);
    showToast(`已將 ${res.count} 筆逾時書籤加入重試佇列`);
  } catch (err) {
    showToast(err.message);
  }
}

$('taskBtnRetryTimeouts').addEventListener('click', triggerRetryTimeouts);
$('cleanupBtnRetryTimeouts').addEventListener('click', triggerRetryTimeouts);

$('cleanupBtnRecheckSelected').addEventListener('click', async () => {
  const ids = [...cleanupSelectedIds];
  if (!ids.length) return showToast('請先勾選要重新檢測的項目');
  await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids });
  cleanupSelectedIds.clear();
  showToast(`已將 ${ids.length} 筆失效連結排入重新檢測`);
});

$('cleanupBtnDeleteDb').addEventListener('click', async () => {
  const ids = [...cleanupSelectedIds];
  if (!ids.length) return showToast('請先勾選要刪除的項目');
  if (!confirm(`確定要從管理後台資料庫移除這 ${ids.length} 筆失效書籤嗎？（不會更動瀏覽器原始書籤）`)) return;
  const data = await sendBg(MSG_TYPE.DELETE_RECORDS, { ids });
  cleanupSelectedIds.clear();
  applyFullState(data);
  showToast(`已從後台移除 ${data.deleted} 筆紀錄`);
});

$('cleanupBtnDeleteChrome').addEventListener('click', async () => {
  const ids = [...cleanupSelectedIds];
  if (!ids.length) return showToast('請先勾選要清理的項目');
  if (!confirm(`警告：確定要將這 ${ids.length} 筆失效連結從「瀏覽器書籤」與本機資料庫同步永久移除嗎？`)) return;
  const data = await sendBg(MSG_TYPE.DELETE_FROM_CHROME_BOOKMARKS, { ids });
  cleanupSelectedIds.clear();
  applyFullState(data);
  showToast(`已移除 ${data.deleted} 筆紀錄（其中 ${data.removedFromChrome} 筆已同步自瀏覽器書籤刪除）`);
});

// ============================================================
// Import / Scan / Export / Settings / Drawer Handlers
// ============================================================
async function handleHtmlImport(file) {
  if (!file) return;
  try {
    const html = await file.text();
    const rawMode = $('importMergeMode')?.value || 'replace';
    const mergeMode = rawMode === 'append' ? 'append' : 'replace';
    const data = await sendBg(MSG_TYPE.IMPORT_BOOKMARKS_HTML, { html, fileName: file.name, mergeMode });
    selectedIds.clear();
    cleanupSelectedIds.clear();
    applyFullState(data);
    showToast(`已匯入 ${file.name}（目前共 ${data.records.length} 筆書籤），可開始批次檢測`);
  } catch (err) {
    showToast(`匯入失敗：${err.message}`);
  }
}

async function handleBrowserImport() {
  try {
    const rawMode = $('importMergeMode')?.value || 'replace';
    const mergeMode = rawMode === 'append' ? 'append' : 'replace';
    const data = await sendBg(MSG_TYPE.IMPORT_BROWSER_BOOKMARKS, { mergeMode });
    selectedIds.clear();
    cleanupSelectedIds.clear();
    applyFullState(data);
    showToast(`已直接讀取瀏覽器書籤（共 ${data.records.length} 筆）`);
  } catch (err) {
    showToast(`讀取失敗：${err.message}`);
  }
}

async function handleStructuredDataImport(file, mergeModeOverride = null) {
  if (!file) return;
  try {
    const text = await file.text();
    const isCsv = /\.csv$/i.test(file.name) || (file.type && file.type.includes('csv'));
    const mergeMode = mergeModeOverride || $('importMergeMode')?.value || 'merge_update';

    const data = isCsv
      ? await sendBg(MSG_TYPE.IMPORT_BOOKMARKS_CSV, { csvText: text, fileName: file.name, mergeMode })
      : await sendBg(MSG_TYPE.IMPORT_BOOKMARKS_JSON, {
          jsonText: text,
          fileName: file.name,
          mergeMode,
          restoreEmbeddedConfig: true,
        });

    selectedIds.clear();
    cleanupSelectedIds.clear();
    settingsHydrated = false;
    applyFullState(data);
    closeExportModal();

    const cfgNote = data.restoredConfig ? '（已一併還原設定與分類規則）' : '';
    const detail =
      data.updatedCount > 0 || data.insertedCount > 0
        ? `更新 ${data.updatedCount || 0} 筆、新增 ${data.insertedCount || 0} 筆`
        : `共 ${data.importedCount} 筆`;
    showToast(`✅ 已匯入 ${file.name}（${detail}）${cfgNote}`);
  } catch (err) {
    showToast(`匯入失敗：${err.message}`);
  }
}

$('topFileInput').addEventListener('change', (e) => { handleHtmlImport(e.target.files?.[0]); e.target.value = ''; });
$('taskFileInput').addEventListener('change', (e) => { handleHtmlImport(e.target.files?.[0]); e.target.value = ''; });
$('taskDataFileInput').addEventListener('change', (e) => { handleStructuredDataImport(e.target.files?.[0]); e.target.value = ''; });
$('modalDataFileInput').addEventListener('change', (e) => {
  handleStructuredDataImport(e.target.files?.[0], $('modalImportMergeMode')?.value || 'merge_update');
  e.target.value = '';
});
$('topBtnBrowserImport').addEventListener('click', handleBrowserImport);
$('taskBtnBrowserImport').addEventListener('click', handleBrowserImport);

$('taskDropZone').addEventListener('dragover', (e) => { e.preventDefault(); $('taskDropZone').classList.add('dragover'); });
$('taskDropZone').addEventListener('dragleave', () => $('taskDropZone').classList.remove('dragover'));
$('taskDropZone').addEventListener('drop', (e) => {
  e.preventDefault();
  $('taskDropZone').classList.remove('dragover');
  handleHtmlImport(e.dataTransfer?.files?.[0]);
});

async function startScan() {
  try {
    await sendBg(MSG_TYPE.START_SCAN);
    await refreshAll();
    showToast('背景檢測已啟動');
  } catch (err) {
    showToast(err.message);
  }
}
async function pauseScan() {
  await sendBg(MSG_TYPE.PAUSE_SCAN);
  await refreshAll();
  showToast('檢測已暫停並保存斷點');
}
async function resumeScan() {
  try {
    await sendBg(MSG_TYPE.RESUME_SCAN);
    await refreshAll();
    showToast('已從斷點繼續檢測');
  } catch (err) {
    showToast(err.message);
  }
}

$('sideBtnStart').addEventListener('click', startScan);
$('taskBtnStart').addEventListener('click', startScan);
$('sideBtnPause').addEventListener('click', pauseScan);
$('taskBtnPause').addEventListener('click', pauseScan);
$('bannerBtnPause').addEventListener('click', pauseScan);
$('sideBtnResume').addEventListener('click', resumeScan);
$('taskBtnResume').addEventListener('click', resumeScan);
$('bannerBtnResume').addEventListener('click', resumeScan);
$('bannerBtnGoTasks').addEventListener('click', () => switchView('tasks'));

$('taskBtnReset').addEventListener('click', async () => {
  if (!confirm('確定要清空 IndexedDB 內所有書籤資料與檢測進度嗎？')) return;
  const data = await sendBg(MSG_TYPE.RESET_ALL_DATA);
  selectedIds.clear();
  cleanupSelectedIds.clear();
  applyFullState(data);
  showToast('已清空本機資料庫');
});

// Export Modal
function openExportModal() {
  $('exportModalBackdrop').classList.remove('hidden');
  $('exportModal').classList.remove('hidden');
}
function closeExportModal() {
  $('exportModalBackdrop').classList.add('hidden');
  $('exportModal').classList.add('hidden');
}

$('topBtnOpenExport').addEventListener('click', openExportModal);
$('btnCloseExportModal').addEventListener('click', closeExportModal);
$('exportModalBackdrop').addEventListener('click', closeExportModal);

document.querySelectorAll('.export-tile').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (state.records.length === 0) return showToast('目前沒有可匯出的書籤資料');
    try {
      const { content, mimeType, filename } = await sendBg(MSG_TYPE.EXPORT_DATA, {
        format: btn.dataset.exportFormat,
        filterMode: $('expFilterMode').value,
        categoryFilter: $('expCategoryFilter').value,
        groupBy: $('expGroupBy').value,
        includeWorkspaceConfig: Boolean($('expIncludeWorkspaceConfig')?.checked),
      });
      downloadFile(content, mimeType, filename);
      closeExportModal();
      showToast(`已匯出 ${filename}`);
    } catch (err) {
      showToast(`匯出失敗：${err.message}`);
    }
  });
});

// Record Detail Drawer
function openDrawer(id) {
  const rec = state.records.find((r) => r.id === id);
  if (!rec) return;
  const meta = CHECK_RESULT_META[rec.check_result] || CHECK_RESULT_META.UNCHECKED;

  $('edId').value = rec.id;
  $('edStatusBadge').textContent = `${meta.badge} ${meta.label}（${meta.hint}）`;
  $('edStatusBadge').style.color = meta.color;
  $('edHttpStatus').textContent = `HTTP ${rec.http_status || 0}`;
  $('edPageTitle').textContent = rec.page_title || '（無）';
  $('edSource').textContent = rec.source === 'chrome_bookmarks' ? '瀏覽器現有書籤' : '外部 HTML 匯入';
  $('edCheckedAt').textContent = rec.checked_at || '尚未檢測';

  $('edOrigUrl').textContent = rec.original_url;
  $('edOrigUrl').href = rec.original_url;

  const redirected = rec.final_url && rec.final_url !== rec.original_url;
  $('edFinalUrlRow').classList.toggle('hidden', !redirected);
  if (redirected) {
    $('edFinalUrl').textContent = rec.final_url;
    $('edFinalUrl').href = rec.final_url;
  }

  $('edWaybackRow').classList.toggle('hidden', !rec.wayback_fallback_url);
  if (rec.wayback_fallback_url) $('edWaybackUrl').href = rec.wayback_fallback_url;

  $('edSummary').textContent = rec.extracted_summary || '（無摘要內容）';
  $('edTitle').value = rec.bookmark_title || '';
  $('edUrl').value = rec.original_url || '';
  $('edFolder').value = rec.folder_path || '未分類';
  $('edCategory').value = rec.category || '未分類';
  $('edTags').value = (rec.tags || []).join(', ');
  $('edNotes').value = rec.notes || '';
  $('edSyncChromeRow').classList.toggle('hidden', !rec.chrome_bookmark_id);
  $('edSyncChrome').checked = Boolean(rec.chrome_bookmark_id);

  $('drawerBackdrop').classList.remove('hidden');
  $('recordDrawer').classList.remove('hidden');
}

function closeDrawer() {
  $('drawerBackdrop').classList.add('hidden');
  $('recordDrawer').classList.add('hidden');
}
$('btnCloseDrawer').addEventListener('click', closeDrawer);
$('drawerBackdrop').addEventListener('click', closeDrawer);

$('btnDrawerSave').addEventListener('click', async () => {
  const id = $('edId').value;
  const tags = $('edTags').value.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
  const data = await sendBg(MSG_TYPE.UPDATE_RECORD, {
    id,
    syncToChrome: Boolean($('edSyncChrome')?.checked),
    patch: {
      bookmark_title: $('edTitle').value,
      original_url: $('edUrl').value,
      folder_path: $('edFolder').value,
      category: $('edCategory').value,
      tags,
      notes: $('edNotes').value,
    },
  });
  applyFullState(data);
  closeDrawer();
  showToast('已儲存變更');
});

$('btnDrawerMoveFolder').addEventListener('click', async () => {
  const id = $('edId').value;
  const targetFolderId = $('edMoveFolderSelect').value;
  if (!id || !targetFolderId) return showToast('請先選擇目標瀏覽器資料夾');
  try {
    const data = await sendBg(MSG_TYPE.MOVE_RECORDS_TO_FOLDER, { ids: [id], targetFolderId });
    chromeFolders = data.folders || chromeFolders;
    populateChromeFolderSelects();
    applyFullState(data);
    openDrawer(id); // refresh drawer fields
    showToast('已移動至指定的瀏覽器書籤資料夾');
  } catch (err) {
    showToast(`移動失敗：${err.message}`);
  }
});

$('btnDrawerRecheck').addEventListener('click', async () => {
  await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids: [$('edId').value] });
  closeDrawer();
  showToast('已加入重新檢測佇列');
});

$('btnDrawerDelete').addEventListener('click', async () => {
  const id = $('edId').value;
  if (!confirm('確定刪除此筆紀錄嗎？')) return;
  const data = await sendBg(MSG_TYPE.DELETE_RECORDS, { ids: [id] });
  selectedIds.delete(id);
  cleanupSelectedIds.delete(id);
  applyFullState(data);
  closeDrawer();
  showToast('已刪除書籤');
});

$('expGroupBy').addEventListener('change', (e) => {
  sendBg(MSG_TYPE.SAVE_SETTINGS, { defaultExportGroupBy: e.target.value }).catch(() => {});
});

function updateAiModelDatalist(provider) {
  const dl = $('aiModelDatalist');
  if (!dl) return;
  const list = AI_MODEL_PRESETS[provider] || [
    ...AI_MODEL_PRESETS.gemini,
    ...AI_MODEL_PRESETS.openai,
    ...AI_MODEL_PRESETS.claude,
  ];
  dl.innerHTML = list
    .map((m) => `<option value="${escapeHtml(m.id)}" label="${escapeHtml(m.label)}"></option>`)
    .join('');
}

// Settings Form
function hydrateSettingsForm(s) {
  $('setConcurrency').value = s.concurrency ?? 4;
  $('setTimeout').value = s.timeoutSeconds ?? 8;
  $('setAutoClassify').checked = s.autoClassifyOnScan !== false;
  $('setMapFolder').checked = s.mapFolderToInitialCategory !== false;
  $('setWayback').checked = Boolean(s.enableWayback);
  $('setWaybackSummary').checked = Boolean(s.fetchWaybackSummary);
  $('setWafTab').checked = Boolean(s.enableWafTabFallback);
  $('setTimeoutRetry').checked = Boolean(s.enableTimeoutRetry);
  $('setDedup').checked = Boolean(s.deduplicateUrls);
  const provider = s.aiProvider || 'none';
  $('setAiProvider').value = provider;
  updateAiModelDatalist(provider);
  $('setAiModel').value = s.aiModel || AI_MODEL_PRESETS[provider]?.[0]?.id || 'gemini-3.5-flash-lite';
  $('setAiApiKey').value = s.aiApiKey || '';

  // Sync personalized UI preferences
  if (s.uiPageSize) {
    pageSize = Number(s.uiPageSize) || 50;
    $('pageSizeSelect').value = String(pageSize);
  }
  if (s.uiSortField) sortField = s.uiSortField;
  if (s.uiSortDir) sortDir = s.uiSortDir;
  if (s.defaultExportGroupBy) $('expGroupBy').value = s.defaultExportGroupBy;
}

$('setAiProvider').addEventListener('change', (e) => {
  const provider = e.target.value;
  updateAiModelDatalist(provider);
  const presetDefault = AI_MODEL_PRESETS[provider]?.[0]?.id;
  if (presetDefault) {
    $('setAiModel').value = presetDefault;
  }
});

$('btnSaveSettings').addEventListener('click', async () => {
  const provider = $('setAiProvider').value;
  const defaultModel = AI_MODEL_PRESETS[provider]?.[0]?.id || 'gemini-3.5-flash-lite';
  const payload = {
    concurrency: Math.max(1, Math.min(10, Number($('setConcurrency').value) || 4)),
    timeoutSeconds: Math.max(3, Math.min(30, Number($('setTimeout').value) || 8)),
    autoClassifyOnScan: $('setAutoClassify').checked,
    mapFolderToInitialCategory: $('setMapFolder').checked,
    enableWayback: $('setWayback').checked,
    fetchWaybackSummary: $('setWaybackSummary').checked,
    enableWafTabFallback: $('setWafTab').checked,
    enableTimeoutRetry: $('setTimeoutRetry').checked,
    deduplicateUrls: $('setDedup').checked,
    aiProvider: provider,
    aiModel: $('setAiModel').value.trim() || defaultModel,
    aiApiKey: $('setAiApiKey').value.trim(),
  };
  await sendBg(MSG_TYPE.SAVE_SETTINGS, payload);
  await refreshAll();
  showToast('所有系統設定已儲存');
});

// ============================================================
// Config & Rules JSON Export / Import
// ============================================================
async function handleExportConfig() {
  try {
    const includeApiKey = Boolean($('chkExportIncludeApiKey')?.checked);
    const { content, mimeType, filename } = await sendBg(MSG_TYPE.EXPORT_CONFIG, { includeApiKey });
    downloadFile(content, mimeType, filename);
    showToast(`已匯出個人化設定與規則：${filename}`);
  } catch (err) {
    showToast(`匯出設定失敗：${err.message}`);
  }
}

async function handleImportConfigFile(file) {
  if (!file) return;
  try {
    const jsonText = await file.text();
    const res = await sendBg(MSG_TYPE.IMPORT_CONFIG, { jsonText });
    settingsHydrated = false;
    await refreshAll();
    const parts = [];
    if (res.importedSettings) parts.push('系統與個人化參數');
    if (res.importedRulesCount > 0) parts.push(`${res.importedRulesCount} 條分類規則`);
    showToast(`已成功匯入 ${parts.join('、')}`);
  } catch (err) {
    showToast(`匯入設定失敗：${err.message}`);
  }
}

$('btnExportConfigJson').addEventListener('click', handleExportConfig);
$('rulesBtnExportConfig').addEventListener('click', handleExportConfig);
$('inputImportConfigJson').addEventListener('change', (e) => {
  handleImportConfigFile(e.target.files?.[0]);
  e.target.value = '';
});
$('rulesInputImportConfig').addEventListener('change', (e) => {
  handleImportConfigFile(e.target.files?.[0]);
  e.target.value = '';
});

// Live incremental updates from Service Worker
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== MSG_TYPE.STATE_UPDATED) return;
  const payload = message.payload || {};
  const prevStatus = state.job?.status;
  state.job = payload.job || state.job;
  state.summary = payload.summary || state.summary;
  state.settings = payload.settings || state.settings;

  if (prevStatus === 'running' && state.job?.status === 'completed') {
    showToast(`✅ 【${state.job.runLabel || '批次檢測'}】已完成！（共 ${state.job.batchCompleted || state.job.checkedCount} 筆）`);
  }

  if (payload.updatedRecord) {
    const idx = state.records.findIndex((r) => r.id === payload.updatedRecord.id);
    if (idx !== -1) state.records[idx] = payload.updatedRecord;
    else state.records.push(payload.updatedRecord);
  }

  renderChromeAndKpis();
  if (currentView === 'tasks') renderTaskCenter();

  clearTimeout(liveRenderTimer);
  liveRenderTimer = setTimeout(() => {
    renderSidebarCategoryTree();
    populateDropdowns();
    if (currentView === 'all') renderDataGrid();
    if (currentView === 'categories') renderCategoryView();
    if (currentView === 'cleanup') renderCleanupTable();
  }, 350);
});

refreshAll().catch((err) => showToast(`初始化失敗：${err.message}`));
