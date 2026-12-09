import { createApp, h, shallowReactive } from 'vue';
import BookmarkTable from './BookmarkTable.vue';
import CategoryTree from './CategoryTree.vue';
import { categoryPath, reconcileCategoryTree } from '../lib/category-tree.js';
import { organizeGroups, reviewGroups, reviewCounts, selectionOutsideResults, normalizeTags } from './query.js';
import { buildSidebarTree } from './sidebar-tree.js';
import { exportBrowserTree } from '../lib/browser-replacement.js';
import {
  AI_MODEL_PRESETS,
  CHECK_RESULT,
  CHECK_RESULT_META,
  DEFAULT_CLASSIFICATION_RULES,
  MSG_TYPE,
  SCAN_STATUS_LIST,
} from '../lib/constants.js';
import { filterItems } from '../lib/exporter.js';
import { locale, t, viewTitle } from './preferences.js';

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
let currentView = 'home';
let reviewGroup = '';
let taskView = '';
let searchTimer;
let drawerBaseline = '';
let drawerTrigger = null;
let drawerBusy = false;
let importBusy = false;
let currentResult = [];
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

async function downloadFile(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  if (chrome.downloads?.download) {
    await chrome.downloads.download({ url, filename, saveAs: true }).finally(() => {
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
  if (currentView === 'folders' && viewName !== 'folders' && folderLevelMovePending) return;
  if (currentView === 'folders' && viewName !== 'folders' && folderMoveDraft &&
      !confirm('尚有未儲存的資料夾移動。要取消預覽並離開嗎？')) return;
  if (currentView === 'folders' && viewName !== 'folders' && folderMoveDraft) $('cancelFolderMove').click();
  if (viewName !== (taskView || currentView)) {
    clearQuerySelection();
    reviewGroup = '';
    currentPage = 1;
  }
  taskView = ['review', 'organize'].includes(viewName) ? viewName : '';
  if (taskView) viewName = 'all';
  currentView = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === (taskView || (viewName === 'categories' ? 'folders' : viewName)));
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  $('pageTitle').textContent = taskView === 'review' ? t('待檢查') : taskView === 'organize' ? t('待整理') : viewTitle(viewName);

  if (viewName === 'all') renderDataGrid();
  if (viewName === 'tasks') renderTaskCenter();
  if (viewName === 'categories') renderCategoryView();
  if (viewName === 'tags') renderTagManager();
  if (viewName === 'folders') {
    refreshChromeFolders().then(() => renderFoldersView()).catch(() => renderFoldersView());
  }
  if (viewName === 'cleanup') renderCleanupTable();
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});
$('openClassificationRules').addEventListener('click', () => switchView('categories'));
$('backToFolderCategories').addEventListener('click', () => switchView('folders'));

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
let folderMoveUndo = [];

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
  $('workspaceWelcome').classList.toggle('hidden', state.records.length > 0);
  $('workspaceWelcomeStatus').textContent = t('讀取書籤到工作台，原本的瀏覽器書籤會保留。');
  $('workspaceImportActions').classList.remove('hidden');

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
  const unclassified = state.records.filter(organizeGroups.uncategorized.match).length;
  const classified = Math.max(0, total - unclassified);
  const classifiedRate = total > 0 ? Math.round((classified / total) * 100) : 0;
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
      const status = job.status === 'paused'
        ? (job.activeUrls?.length ? '正在暫停' : '已暫停')
        : '正在執行';
      $('liveBannerLabel').textContent = `${t(status)} · ${t(runName)}`;
      $('liveBannerCount').textContent = `${displayDone} / ${displayTotal}（${pct}%），剩餘 ${Math.max(0, displayTotal - displayDone)} 筆`;
      $('liveBannerBar').style.width = `${pct}%`;
      const activeText = job.activeUrls?.length
        ? t('目前檢測：{url}', { url: job.activeUrls[0] })
        : t('待測佇列剩餘 {count} 筆', { count: remainingTotal });
      $('liveBannerUrl').textContent = activeText;
      $('bannerBtnPause').classList.toggle('hidden', job.status !== 'running');
      $('bannerBtnResume').classList.toggle('hidden', job.status !== 'paused');
    }
  }

  // KPI strip
  $('kpiTotal').textContent = total;
  $('kpiCheckedSub').textContent = t('已檢測 {checked} 筆 / 未測 {unchecked} 筆', { checked, unchecked: s.unchecked || 0 });
  $('kpiValid').textContent = valid;
  $('kpiValidRate').textContent = t('存活率 {rate}%', { rate: validRate });
  $('kpiInvalid').textContent = invalidOnly;
  $('kpiUnknownSub').textContent = t('防護阻擋待確認：{count} 筆', { count: unknown });
  $('kpiClassified').textContent = `${classifiedRate}%`;
  $('kpiClassifiedSub').textContent = t('已放入分類資料夾 {classified} / 未分類 {unclassified}', { classified, unclassified });

  // Sidebar badges & live scanner
  $('badgeAll').textContent = total;
  $('badgeCleanup').textContent = reviewCounts(state.records).total;
  $('badgeOrganize').textContent = reviewCounts(state.records, organizeGroups).total;
  const [label, cls] = JOB_LABELS[job.status] || JOB_LABELS.idle;
  $('badgeTasks').textContent = isActiveRun ? `${pct}%` : t(label);
  $('sidebarStatusPill').textContent = t(label);
  $('sidebarStatusPill').className = `pill ${cls}`;
  $('sidebarProgressText').textContent = `${displayDone} / ${displayTotal} (${pct}%)`;
  $('sidebarProgressBar').style.width = `${pct}%`;

  if (job.sourceName) {
    $('sourceSubtitle').textContent = t('資料來源：{source}（共 {total} 筆、{folders} 個資料夾）• IndexedDB 本地資料庫', {
      source: t(job.sourceName), total, folders: job.folderCount || 0,
    });
  } else {
    $('sourceSubtitle').textContent = t('全獨立本地運行 • IndexedDB 持久化資料庫');
  }

  if (job.status === 'running' && job.activeUrls?.length) {
    $('sidebarActiveUrl').textContent = ` ${job.activeUrls[0]}`;
  } else if (job.status === 'paused') {
    $('sidebarActiveUrl').textContent = t('尚餘 {count} 筆（可續傳）', { count: remainingTotal });
  } else if (job.status === 'completed') {
    $('sidebarActiveUrl').textContent = t('所有書籤檢測已完成');
  } else if (total > 0) {
    $('sidebarActiveUrl').textContent = t('已載入 {total} 筆書籤，隨時可開始檢測', { total });
  } else {
    $('sidebarActiveUrl').textContent = t('請先讀取瀏覽器書籤或匯入 HTML');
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

const sidebarFolderList = $('sidebarCategoryTree');
const sidebarFolderStorage = 'workspaceOpenFolders';
let openSidebarFolders;
try {
  const saved = JSON.parse(localStorage.getItem(sidebarFolderStorage));
  openSidebarFolders = Array.isArray(saved) ? new Set(saved) : null;
} catch {
  openSidebarFolders = null;
}
let sidebarTreeFingerprint = '';

function updateSidebarSelection() {
  const selected = currentView === 'all' && !taskView ? $('filterFolder').value : '';
  for (const button of sidebarFolderList.querySelectorAll('[data-tree-folder]')) {
    const active = button.dataset.treeFolder === selected;
    button.classList.toggle('tree-item-current', active);
    if (active) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function renderSidebarCategoryTree() {
  const roots = buildSidebarTree(chromeFolders, state.records);
  if (!openSidebarFolders && roots.length) openSidebarFolders = new Set(roots.map(({ path }) => path));
  if (!openSidebarFolders) openSidebarFolders = new Set();
  const fingerprint = JSON.stringify([roots, [...openSidebarFolders]]);
  if (fingerprint === sidebarTreeFingerprint) {
    updateSidebarSelection();
    return;
  }
  sidebarTreeFingerprint = fingerprint;
  const focusedPath = document.activeElement?.dataset.treeFolder;
  const scroll = sidebarFolderList.scrollTop;
  function render(nodes) {
    return `<ul class="sidebar-folder-branch">${nodes.map((node) => {
      const expanded = openSidebarFolders.has(node.path);
      const toggle = node.children.length
        ? `<button type="button" class="sidebar-tree-action" data-toggle-folder="${escapeHtml(node.path)}"
             aria-expanded="${expanded}" aria-label="${escapeHtml(t(expanded ? '收合 {name}' : '展開 {name}', { name: node.name }))}">
             <svg class="ui-icon sidebar-folder-chevron" aria-hidden="true"><use href="icons/interface.svg#chevron"></use></svg>
           </button>`
        : '<span class="sidebar-tree-action-spacer"></span>';
      return `<li><div class="sidebar-folder-row">${toggle}
        <button type="button" class="tree-item" data-tree-folder="${escapeHtml(node.path)}" title="${escapeHtml(node.path)}">
          <svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#folder"></use></svg>
          <span class="sidebar-folder-name">${escapeHtml(node.name)}</span>
          <span class="tree-count" title="${escapeHtml(t('此資料夾的工作台書籤數'))}">${node.count}</span>
        </button></div>
        ${expanded && node.children.length ? render(node.children) : ''}</li>`;
    }).join('')}</ul>`;
  }
  sidebarFolderList.innerHTML = roots.length ? render(roots) : `<div class="sidebar-empty">${escapeHtml(t('尚無分類資料夾'))}</div>`;
  updateSidebarSelection();
  sidebarFolderList.scrollTop = scroll;
  if (focusedPath) [...sidebarFolderList.querySelectorAll('[data-tree-folder]')]
    .find((button) => button.dataset.treeFolder === focusedPath)?.focus({ preventScroll: true });
}

function toggleSidebarFolder(path) {
  if (!openSidebarFolders.delete(path)) openSidebarFolders.add(path);
  localStorage.setItem(sidebarFolderStorage, JSON.stringify([...openSidebarFolders]));
  renderSidebarCategoryTree();
}

sidebarFolderList.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-toggle-folder]');
  if (toggle) {
    const path = toggle.dataset.toggleFolder;
    toggleSidebarFolder(path);
    [...sidebarFolderList.querySelectorAll('[data-toggle-folder]')]
      .find((button) => button.dataset.toggleFolder === path)?.focus({ preventScroll: true });
    return;
  }
  const folder = event.target.closest('[data-tree-folder]');
  if (folder) browseFolderCategory(folder.dataset.treeFolder);
});

sidebarFolderList.addEventListener('keydown', (event) => {
  const folder = event.target.closest('[data-tree-folder]');
  if (!folder || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const items = [...sidebarFolderList.querySelectorAll('[data-tree-folder]')];
  const index = items.indexOf(folder);
  const path = folder.dataset.treeFolder;
  const toggle = folder.parentElement.querySelector('[data-toggle-folder]');
  if (event.key === 'ArrowUp') items[index - 1]?.focus();
  else if (event.key === 'ArrowDown') items[index + 1]?.focus();
  else if (event.key === 'ArrowRight' && toggle) {
    if (!openSidebarFolders.has(path)) toggleSidebarFolder(path);
    else folder.closest('li').querySelector('ul [data-tree-folder]')?.focus();
  } else if (event.key === 'ArrowLeft') {
    if (toggle && openSidebarFolders.has(path)) toggleSidebarFolder(path);
    else folder.closest('li').parentElement.closest('li')?.querySelector('[data-tree-folder]')?.focus();
  }
});

$('collapseSidebarFolders').addEventListener('click', () => {
  openSidebarFolders.clear();
  localStorage.setItem(sidebarFolderStorage, '[]');
  renderSidebarCategoryTree();
});

function browseFolderCategory(path) {
  $('btnClearFilters').click();
  const filter = $('filterFolder');
  if (![...filter.options].some(({ value }) => value === path)) filter.add(new Option(path, path));
  filter.value = path;
  switchView('all');
  updateSidebarSelection();
}

let tagInventory = [];

function browseTag(value) {
  $('btnClearFilters').click();
  $('filterTag').value = value;
  switchView('all');
}

function renderTagManager() {
  const query = $('tagManagerSearch').value.trim().toLocaleLowerCase(locale);
  const order = $('tagManagerOrder').value;
  const tags = tagInventory.filter(([tag]) => tag.toLocaleLowerCase(locale).includes(query))
    .sort(([a, aCount], [b, bCount]) => (order === 'count' ? bCount - aCount : 0) || a.localeCompare(b, locale));
  const tagList = $('bookmarkTagList');
  $('tagManagerCount').textContent = t('顯示 {shown} 個標籤，共 {total} 個', { shown: tags.length, total: tagInventory.length });
  tagList.replaceChildren(...tags.map(([tag, count]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline btn-sm';
    button.textContent = `#${tag}（${count} 筆）`;
    button.addEventListener('click', () => browseTag(`tag:${tag}`));
    return button;
  }));
  if (!tags.length) tagList.textContent = t(query ? '找不到符合的標籤' : '尚無書籤標籤');
}

$('tagManagerSearch').addEventListener('input', renderTagManager);
$('tagManagerOrder').addEventListener('change', renderTagManager);
$('browseUntagged').addEventListener('click', () => browseTag('untagged'));
$('suggestBookmarkTags').addEventListener('click', async () => {
  const button = $('suggestBookmarkTags');
  if (button.disabled) return;
  const ids = state.records.filter((record) => !record.tags?.length).map(({ id }) => id);
  if (!ids.length) {
    showToast(t('沒有未加標籤的書籤'));
    return;
  }
  button.disabled = true;
  try {
    const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch: { suggestTags: true } });
    applyFullState(data);
    showToast(data.updated ? t('已為 {count} 筆書籤補上標籤', { count: data.updated }) : t('未找到符合預設標籤規則的書籤'));
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
});

function populateDropdowns() {
  const counts = new Map();
  for (const record of state.records) {
    for (const tag of new Set(record.tags || [])) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  const tags = [...counts].sort(([a], [b]) => a.localeCompare(b, locale));
  tagInventory = tags;
  if (currentView === 'tags') renderTagManager();
  $('knownTags').replaceChildren(...tags.map(([tag, count]) => new Option(`${tag}（${count} 筆）`, tag)));
  const tagFilter = $('filterTag');
  const previousTag = tagFilter.value;
  tagFilter.replaceChildren(
    new Option(t('全部標籤'), ''),
    new Option(t('沒有標籤'), 'untagged'),
    ...tags.map(([tag, count]) => new Option(`#${tag} (${count})`, `tag:${tag}`)),
  );
  if ([...tagFilter.options].some((option) => option.value === previousTag)) tagFilter.value = previousTag;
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
  $('filterCategory').innerHTML = '<option value="all">' + escapeHtml(t('全部建議分類')) + '</option>' + catOptions;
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
    '<option value="all">' + escapeHtml(t('全部資料夾分類')) + '</option>' +
    [...folders].sort().map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (prevFolder !== 'all' && !folders.has(prevFolder)) $('filterFolder').add(new Option(prevFolder, prevFolder));
  $('filterFolder').value = prevFolder;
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

  const groups = taskView === 'organize' ? organizeGroups : reviewGroups;
  const taskFilters = reviewGroup ? [groups[reviewGroup].match] : Object.values(groups).map(({ match }) => match);
  const filtered = (state.records || []).filter((rec) => {
    if (groups === reviewGroups && taskView && rec.skip_scan) return false;
    if (taskView && !taskFilters.some((match) => match(rec))) return false;
    if (st === 'SKIPPED' && !rec.skip_scan) return false;
    if (st === 'INVALID_ONLY' && (rec.skip_scan || rec.is_valid === true || rec.check_result === CHECK_RESULT.UNCHECKED)) return false;
    if (!['all', 'SKIPPED', 'INVALID_ONLY'].includes(st) && rec.check_result !== st) return false;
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
    const cmp = va.localeCompare(vb, locale);
    return sortDir === 'asc' ? cmp : -cmp;
  });

  return filtered;
}

function updateBulkBar() {
  $('bulkBar').classList.toggle('hidden', selectedIds.size === 0);
  const hidden = selectedIds.size ? selectionOutsideResults(selectedIds, currentResult) : 0;
  $('bulkCount').textContent = t('已勾選 {count} 筆', { count: selectedIds.size }) +
    (hidden ? t('（{count} 筆不在目前結果）', { count: hidden }) : '');
}

function clearQuerySelection() {
  if (!selectedIds.size) return;
  selectedIds.clear();
  showToast('檢視條件已變更，已清除原有勾選');
}

const filterIds = ['filterSearch', 'filterStatus', 'filterCategory', 'filterFolder', 'filterTag'];

function renderQueryControls() {
  const chips = [];
  for (const id of filterIds) {
    const control = $(id);
    if (!control.value || (id !== 'filterSearch' && control.value === 'all')) continue;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'btn btn-outline btn-sm';
    chip.textContent = `${control.selectedOptions?.[0]?.textContent || control.value} ×`;
    chip.addEventListener('click', () => {
      control.value = id === 'filterSearch' || id === 'filterTag' ? '' : 'all';
      clearQuerySelection();
      currentPage = 1;
      renderDataGrid();
    });
    chips.push(chip);
  }
  $('activeFilterChips').replaceChildren(...chips);

  const bar = $('reviewGroups');
  bar.classList.toggle('hidden', !taskView);
  if (!taskView) return;
  const organizing = taskView === 'organize';
  const groups = organizing ? organizeGroups : reviewGroups;
  const { total, counts } = reviewCounts(state.records, groups);
  const buttons = [['', organizing ? '全部待整理' : '全部待檢查', total], ...Object.entries(groups).map(([key, group]) => [key, group.label, counts[key]])];
  bar.replaceChildren(...buttons.map(([key, label, count]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline btn-sm';
    button.textContent = `${t(label)}（${count}）`;
    button.setAttribute('aria-pressed', String(reviewGroup === key));
    button.addEventListener('click', () => {
      clearQuerySelection();
      reviewGroup = key;
      currentPage = 1;
      renderDataGrid();
    });
    return button;
  }));
  const cleanup = document.createElement('button');
  cleanup.type = 'button';
  cleanup.className = 'btn btn-outline btn-sm';
  cleanup.textContent = t(organizing ? '分類資料夾' : '異常清理與刪除');
  cleanup.addEventListener('click', () => switchView(organizing ? 'folders' : 'cleanup'));
  bar.append(cleanup);
  if (organizing) {
    const tags = document.createElement('button');
    tags.type = 'button';
    tags.className = 'btn btn-outline btn-sm';
    tags.textContent = t('標籤管理');
    tags.addEventListener('click', () => switchView('tags'));
    bar.append(tags);
  }
}

function renderDataGrid() {
  updateSidebarSelection();
  renderQueryControls();
  const filtered = getFilteredAndSortedRecords();
  currentResult = filtered;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;

  const start = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize);

  $('paginationInfo').textContent = t('顯示第 {start}–{end} 筆，共 {matches} 筆（總資料庫 {total} 筆）', {
    start: filtered.length ? start + 1 : 0, end: Math.min(start + pageSize, filtered.length),
    matches: filtered.length, total: state.records.length,
  });
  $('pageIndicator').textContent = `${currentPage} / ${totalPages}`;
  $('btnPrevPage').disabled = currentPage <= 1;
  $('btnNextPage').disabled = currentPage >= totalPages;

  tableState.rows = pageItems.map((record) => ({
    ...record,
    statusMeta: CHECK_RESULT_META[record.check_result] || { label: '狀態未知', hint: record.check_result, color: '#64748b' },
  }));
  tableState.sortField = sortField;
  tableState.sortDir = sortDir;
  refreshTableSelection();
}

const optionalColumns = [...document.querySelectorAll('[data-optional-column]')];
const savedColumns = localStorage.getItem('bookmarkHiddenColumns');
const hiddenColumns = new Set(savedColumns === null ? ['time'] : savedColumns.split(','));
const tableState = shallowReactive({ rows: [], selected: new Set(), sortField, sortDir, hiddenColumns });
for (const input of optionalColumns) {
  input.checked = !hiddenColumns.has(input.dataset.optionalColumn);
  input.addEventListener('change', () => {
    tableState.hiddenColumns = new Set(optionalColumns.filter((control) => !control.checked)
      .map((control) => control.dataset.optionalColumn));
    localStorage.setItem('bookmarkHiddenColumns', [...tableState.hiddenColumns].join(','));
  });
}

function refreshTableSelection() {
  tableState.selected = new Set(selectedIds);
  updateBulkBar();
}

function changeTableSelection(id, checked) {
  if (checked) selectedIds.add(id);
  else selectedIds.delete(id);
}

createApp({
  render: () => h(BookmarkTable, {
    ...tableState,
    onSelect(id, checked) {
      changeTableSelection(id, checked);
      refreshTableSelection();
    },
    onSelectPage(checked) {
      for (const { id } of tableState.rows) changeTableSelection(id, checked);
      refreshTableSelection();
    },
    onSort(field) {
      sortDir = sortField === field && sortDir === 'asc' ? 'desc' : 'asc';
      sortField = field;
      sendBg(MSG_TYPE.SAVE_SETTINGS, { uiSortField: sortField, uiSortDir: sortDir }).catch(() => {});
      renderDataGrid();
    },
    onEdit: openDrawer,
    onFilterTag(tag) {
      $('filterTag').value = `tag:${tag}`;
      clearQuerySelection();
      currentPage = 1;
      renderDataGrid();
    },
    async onRecheck(id) {
      try {
        await sendBg(MSG_TYPE.RECHECK_RECORDS, { ids: [id] });
        showToast('已加入重新檢測佇列');
      } catch (error) {
        showToast(error.message);
      }
    },
  }),
}).mount('#bookmark-table');

filterIds.forEach((id) => {
  $(id).addEventListener(id === 'filterSearch' ? 'input' : 'change', () => {
    clearQuerySelection();
    refreshTableSelection();
    currentPage = 1;
    clearTimeout(searchTimer);
    if (id === 'filterSearch') searchTimer = setTimeout(renderDataGrid, 250);
    else renderDataGrid();
  });
});

$('btnClearFilters').addEventListener('click', () => {
  clearQuerySelection();
  $('filterSearch').value = '';
  $('filterStatus').value = 'all';
  $('filterCategory').value = 'all';
  $('filterFolder').value = 'all';
  $('filterTag').value = '';
  currentPage = 1;
  renderDataGrid();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest('input, select, textarea, [contenteditable], dialog[open]') ||
      !$('recordDrawer').classList.contains('hidden')) return;
  event.preventDefault();
  switchView('all');
  if (currentView === 'all') $('filterSearch').focus();
});

$('pageSizeSelect').addEventListener('change', (e) => {
  pageSize = Number(e.target.value) || 50;
  currentPage = 1;
  sendBg(MSG_TYPE.SAVE_SETTINGS, { uiPageSize: pageSize }).catch(() => {});
  renderDataGrid();
});
$('btnPrevPage').addEventListener('click', () => { if (currentPage > 1) { currentPage--; renderDataGrid(); } });
$('btnNextPage').addEventListener('click', () => { currentPage++; renderDataGrid(); });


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
  const tags = normalizeTags([$('bulkTags').value]);
  if (!ids.length) return;
  if (!tags.length && mode !== 'clearTags') {
    showToast('請輸入至少一個標籤');
    return;
  }
  const action = $('bulkTagMode').selectedOptions[0].textContent;
  if (!confirm(`對已勾選的 ${ids.length} 筆書籤套用「${action}」？\n${tags.join('、') || '將清空這些書籤的所有標籤'}`)) return;
  button.disabled = true;
  try {
    const patch = mode === 'clearTags' ? { replaceTags: [] } : { [mode]: tags };
    const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch });
    for (const id of ids) selectedIds.delete(id);
    applyFullState(data);
    showToast(`已處理 ${data.updated} 筆書籤的標籤`);
  } catch (error) {
    showToast(`標籤更新失敗：${error.message}`);
  } finally {
    button.disabled = false;
  }
});

for (const [buttonId, skipScan] of [['btnBulkSkipScan', true], ['btnBulkResumeScan', false]]) {
  $(buttonId).addEventListener('click', async (event) => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const action = t(skipScan ? '加入檢測例外' : '移除檢測例外');
    if (!confirm(`${action}（${ids.length}）？`)) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch: { skip_scan: skipScan } });
      for (const id of ids) selectedIds.delete(id);
      applyFullState(data);
      showToast(`${action}（${data.updated}）`);
    } catch (error) {
      showToast(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

$('btnBulkCategory').addEventListener('click', async () => {
  const ids = [...selectedIds];
  const category = $('bulkCategorySelect').value;
  if (!ids.length) return;
  const data = await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids, patch: { category } });
  selectedIds.clear();
  applyFullState(data);
  showToast(`已將 ${data.updated} 筆書籤修改為「${category}」`);
});

function reviewAiSuggestions(suggestions) {
  const dialog = $('aiOrganizationReview');
  const apply = $('applyAiOrganization');
  const foldersMode = !suggestions[0].tags;
  $('aiOrganizationTitle').textContent = t(foldersMode ? 'AI 推薦資料夾' : 'AI 補標籤');
  $('aiOrganizationHint').textContent = t(foldersMode
    ? '套用勾選項目後，會依建議建立資料夾或寫入目的地。'
    : '勾選要補上的標籤建議。');
  const entries = suggestions.map((suggestion) => {
    const row = document.createElement('label');
    row.className = 'ai-suggestion';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = Boolean(suggestion.keep);
    checkbox.checked = !checkbox.disabled;
    const details = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = suggestion.title;
    const proposed = document.createElement('small');
    proposed.className = 'muted';
    if (foldersMode) {
      const current = document.createElement('small');
      current.className = 'muted';
      current.textContent = t('目前位置：{path}', { path: suggestion.currentPath || t('未分類') });
      details.append(title, current);
      proposed.textContent = suggestion.keep ? t('保留原位') : t(suggestion.folder.newTitle
        ? '建立資料夾並移入：{path}' : '移至現有資料夾：{path}', { path: suggestion.folder.path });
    } else {
      details.append(title);
      proposed.textContent = suggestion.tags.map((tag) => `#${tag}`).join(' · ');
    }
    details.append(proposed);
    if (suggestion.reason) {
      const reason = document.createElement('small');
      reason.className = 'muted';
      reason.textContent = suggestion.reason;
      details.append(reason);
    }
    row.append(checkbox, details);
    return { row, checkbox, suggestion };
  });
  const list = $('aiOrganizationSuggestions');
  list.replaceChildren(...entries.map(({ row }) => row));
  apply.disabled = !entries.some(({ checkbox }) => checkbox.checked);
  list.onchange = () => { apply.disabled = !entries.some(({ checkbox }) => checkbox.checked); };
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'apply' ? entries.filter(({ checkbox }) => checkbox.checked).map(({ suggestion }) => suggestion) : []);
    }, { once: true });
    dialog.showModal();
  });
}

async function organizeSelectedWithAi(organizeMode) {
  const ids = [...selectedIds];
  if (!ids.length) return;
  if (!state.settings?.aiApiKey || !state.settings.aiProvider || state.settings.aiProvider === 'none') {
    showToast(t('請先在系統設定選擇 AI 供應商並填入 API Key'));
    switchView('settings');
    return;
  }
  const message = organizeMode === 'tags'
    ? '將 {count} 筆書籤的網域、標題、摘要與現有標籤送給設定中的 AI 供應商。要產生補標籤建議嗎？'
    : '將 {count} 筆書籤的網域、標題、摘要、標籤、目前位置及可選資料夾送給設定中的 AI 供應商。要推薦資料夾嗎？';
  if (!confirm(t(message, { count: ids.length }))) return;
  const buttons = [$('btnAiSuggestTags'), $('btnAiSuggestFolders')];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const suggestions = [];
    for (let index = 0; index < ids.length; index += 12) {
      showToast(t('AI 分析中（{done}/{total}）', { done: Math.min(index + 12, ids.length), total: ids.length }));
      const data = await sendBg(MSG_TYPE.RUN_AI_CLASSIFY, { ids: ids.slice(index, index + 12), organizeMode });
      suggestions.push(...data.suggestions);
    }
    if (!suggestions.length) {
      showToast(t('AI 沒有找到可套用的建議'));
      return;
    }
    const approved = await reviewAiSuggestions(suggestions);
    if (!approved.length) return;
    let applied = 0;
    let failures = 0;
    for (const { id, folder, tags } of approved) {
      try {
        const data = folder
          ? await sendBg(MSG_TYPE.MOVE_RECORDS_TO_FOLDER, { ids: [id], targetFolderId: folder.id, newFolderTitle: folder.newTitle })
          : await sendBg(MSG_TYPE.BULK_UPDATE_RECORDS, { ids: [id], patch: { addTags: tags } });
        const updated = folder ? data.movedCount + data.createdCount : data.updated;
        if (updated) selectedIds.delete(id);
        applied += updated;
        failures += Number(!updated);
        chromeFolders = data.folders || chromeFolders;
        applyFullState(data);
      } catch {
        failures++;
      }
    }
    showToast(t('已套用 {applied} 筆 AI 建議，未完成 {failed} 筆', { applied, failed: failures }));
  } catch (error) {
    showToast(t('AI 整理失敗：{message}', { message: error.message }));
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

$('btnAiSuggestTags').addEventListener('click', () => organizeSelectedWithAi('tags'));
$('btnAiSuggestFolders').addEventListener('click', () => organizeSelectedWithAi('folders'));

$('btnBulkMoveFolder').addEventListener('click', async () => {
  const button = $('btnBulkMoveFolder');
  if (button.disabled) return;
  const ids = [...selectedIds];
  if (!ids.length) return;
  const destination = await pickFolder(`選擇 ${ids.length} 筆書籤的目的地`);
  const targetFolderId = destination?.id;
  const hidden = selectionOutsideResults(selectedIds, getFilteredAndSortedRecords());
  if (!destination || !confirm(`將 ${ids.length} 筆書籤（${hidden} 筆不在目前結果）移至「${destination.path}」？瀏覽器中的書籤可能移動或新增。`)) return;
  button.disabled = true;
  try {
    const data = await sendBg(MSG_TYPE.MOVE_RECORDS_TO_FOLDER, { ids, targetFolderId });
    chromeFolders = data.folders || chromeFolders;
    populateChromeFolderSelects();
    selectedIds.clear();
    applyFullState(data);
    showToast(`已完成：移動 ${data.movedCount} 筆、新建寫入 ${data.createdCount} 筆至瀏覽器書籤`);
  } catch (err) {
    showToast(`移動失敗：${err.message}`);
  } finally {
    button.disabled = false;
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
  if (!selectedIds.size) return;
  openExportModal('selected');
});

$('btnBulkDelete').addEventListener('click', async () => {
  const ids = [...selectedIds];
  if (!ids.length) return;
  const hidden = selectionOutsideResults(selectedIds, getFilteredAndSortedRecords());
  if (!confirm(`從工作台移除 ${ids.length} 筆書籤（${hidden} 筆不在目前結果）？瀏覽器書籤不受影響。`)) return;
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
  $('taskStatusPill').textContent = t(label);
  $('taskStatusPill').className = `pill ${cls}`;
  const runTitle = isActiveRun ? `${t(job.runLabel || '批次檢測')} · ` : '';
  $('taskProgressLabel').textContent = runTitle + t('{done} / {total} 已檢測（{pct}%）', { done: displayDone, total: displayTotal, pct });
  $('taskProgressBar').style.width = `${pct}%`;
  $('taskQueueBreakdown').textContent = t('待測主佇列：{primary} ｜ 逾時重試佇列：{retry} ｜ WAF 背景分頁佇列：{blocked}', {
    primary: job.remainingPrimary || 0, retry: job.remainingTimeoutRetry || 0, blocked: job.remainingWaf || 0,
  });

  if (job.activeUrls?.length) {
    $('taskActiveList').innerHTML = job.activeUrls.map((u) => `<div><svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#clock"></use></svg> ${escapeHtml(u)}</div>`).join('');
  } else {
    $('taskActiveList').innerHTML = `<div class="muted">${escapeHtml(t('目前無進行中的網路請求'))}</div>`;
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
        <div class="bar-label">${escapeHtml(t(meta.label))}</div>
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
const categoryTreeStorageKey = 'bookmarkCategoryTree';
let savedCategoryTree = [];
try {
  const value = JSON.parse(localStorage.getItem(categoryTreeStorageKey) || '[]');
  if (Array.isArray(value)) savedCategoryTree = value.filter((item) => item && typeof item.name === 'string');
} catch {
  // An unreadable preference falls back to a flat category list.
}
const categoryTreeState = shallowReactive({ names: [], counts: {}, saved: savedCategoryTree });

function currentCategoryNames() {
  return [...new Set([
    ...Object.keys(state.summary?.by_category || {}),
    ...(state.classificationRules || []).map(({ name }) => name),
    ...state.records.map(({ category }) => category),
  ].filter(Boolean))];
}

createApp({
  render: () => h(CategoryTree, {
    ...categoryTreeState,
    onSave(rows) {
      localStorage.setItem(categoryTreeStorageKey, JSON.stringify(rows));
      categoryTreeState.saved = rows;
      showToast('已儲存工作台分類結構');
    },
    onBrowse(name) {
      $('btnClearFilters').click();
      $('filterCategory').value = name;
      switchView('all');
    },
  }),
}).mount('#categoryTreeEditor');

function renderCategoryView() {
  categoryTreeState.names = currentCategoryNames();
  categoryTreeState.counts = state.summary?.by_category || {};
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
  if (!confirm(`重新分類全部 ${state.records.length} 筆書籤？這可能覆蓋現有分類。可先取消並匯出 JSON 備份。`)) return;
  const data = await sendBg(MSG_TYPE.RUN_AUTO_CLASSIFY, { forceOverwrite: true });
  applyFullState(data);
  showToast('已強制套用規則重新分類所有書籤');
});

$('btnAiClassify').addEventListener('click', async () => {
  const btn = $('btnAiClassify');
  if (!state.settings?.aiProvider || state.settings.aiProvider === 'none' || !state.settings.aiApiKey) {
    switchView('settings');
    $('setAiProvider').focus();
    return;
  }
  if (!confirm('將有效且未分類的書籤內容傳送至所選 AI 服務？供應商可能收費。')) return;
  btn.disabled = true;
  btn.textContent = ' AI 分析中...';
  try {
    const data = await sendBg(MSG_TYPE.RUN_AI_CLASSIFY, { batchLimit: 20 });
    applyFullState(data);
    showToast(`AI 已完成 ${data.classifiedCount} 筆書籤分類與標籤標註`);
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = ' AI 輔助分類（有效且未分類）';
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
  const replacing = $('syncActionMode').value === 'replace_all';
  $('syncFilterMode').disabled = replacing;
  $('syncCategoryFilter').disabled = replacing;
  if (replacing) {
    $('syncPreviewBox').textContent = `將使用工作台全部 ${state.records.length} 筆書籤。請選擇書籤列或其他頂層資料夾，並在確認視窗下載瀏覽器書籤備份。`;
    return;
  }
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
  $('chromeFolderTreeList').inert = folderLevelMovePending;
  $('saveFolderMove').disabled = folderLevelMovePending || !folderMoveDraft;
  $('cancelFolderMove').disabled = folderLevelMovePending || !folderMoveDraft;
  $('undoFolderMove').disabled = folderLevelMovePending || Boolean(folderMoveDraft) || !folderMoveUndo.length;
  $('folderMovePreview').textContent = folderMoveDraft
    ? t('有 {count} 筆待儲存的資料夾移動', { count: folderMoveDraft.moves.length }) : '';
}

async function applyFolderMoves(undo = false) {
  if (folderLevelMovePending) return;
  const moves = undo ? folderMoveUndo : folderMoveDraft?.moves;
  if (!moves?.length) return;
  folderLevelMovePending = true;
  renderFolderMoveControls();
  const completedUndo = [];
  let latest;
  try {
    while (moves.length) {
      const move = moves[0];
      const source = chromeFolders.find(({ id }) => id === move.folderId);
      if (!source) throw new Error(t('找不到指定的資料夾'));
      latest = await sendBg(MSG_TYPE.MOVE_CHROME_FOLDER, {
        ...move, expectedParentId: source.parentId, expectedIndex: source.index,
      });
      if (!undo) completedUndo.unshift(latest.undoMove);
      moves.shift();
      chromeFolders = latest.folders;
      collapsedFolderIds.delete(move.targetParentId);
    }
    showToast(t(undo ? '已復原上次儲存的資料夾移動' : '已儲存所有資料夾移動'));
  } catch (err) {
    showToast(t('尚有 {count} 筆資料夾移動未完成：{message}', { count: moves.length, message: err.message }));
  } finally {
    if (completedUndo.length) {
      folderMoveDraft.undo.unshift(...completedUndo);
      folderMoveUndo = [...folderMoveDraft.undo];
    }
    if (!undo && !moves.length) folderMoveDraft = null;
    folderLevelMovePending = false;
    if (latest) applyFullState(latest);
    renderFolderMoveControls();
  }
}

function requestFolderMove(folderId, targetParentId, anchor = null) {
  if (folderLevelMovePending) return;
  const folders = previewFolderOrder();
  const source = folders.find((folder) => folder.id === folderId);
  const target = folders.find((folder) => folder.id === targetParentId);
  if (!source || !target || (!anchor && source.parentId === target.id)) return;
  let ancestor = target;
  while (ancestor) {
    if (ancestor.id === folderId) {
      showToast('不能移到自己或子資料夾內');
      return;
    }
    ancestor = folders.find((folder) => folder.id === ancestor.parentId);
  }
  const move = { folderId, targetParentId };
  if (anchor) {
    move.anchorId = anchor.folder.id;
    move.afterAnchor = anchor.after;
  }
  folderMoveDraft ??= { moves: [], undo: [] };
  folderMoveDraft.moves.push(move);
  collapsedFolderIds.delete(targetParentId);
  renderFoldersView();
  renderFolderMoveControls();
}

$('saveFolderMove').addEventListener('click', () => applyFolderMoves());
$('cancelFolderMove').addEventListener('click', () => {
  folderMoveDraft = null;
  renderFoldersView();
  renderFolderMoveControls();
});
$('undoFolderMove').addEventListener('click', () => applyFolderMoves(true));

const folderList = $('chromeFolderTreeList');
let folderPickerSource;
let folderPickerChoose;

function renderFolderPicker() {
  const query = $('folderPickerSearch').value.trim().toLowerCase();
  const excluded = new Set(folderPickerSource ? [folderPickerSource.id] : []);
  const choices = document.createElement('ul');
  choices.className = 'folder-picker-branches';
  const branches = new Map();
  const folders = folderPickerSource ? previewFolderOrder() : chromeFolders;
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  for (const folder of folders) {
    if (excluded.has(folder.id) || excluded.has(folder.parentId)) {
      excluded.add(folder.id);
      continue;
    }
    if (!folder.path.toLowerCase().includes(query)) continue;
    const currentParent = folder.id === folderPickerSource?.parentId;
    if (query && currentParent) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'folder-picker-option';
    button.dataset.level = String(Math.min(folder.depth, 2));
    button.disabled = currentParent;
    button.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#folder"></use></svg>';
    const label = document.createElement('span');
    label.className = 'folder-picker-label';
    if (query) {
      const parent = foldersById.get(folder.parentId);
      if (parent) {
        const path = document.createElement('small');
        path.textContent = parent.path;
        label.append(path);
      }
    }
    const name = document.createElement('span');
    name.textContent = folder.title;
    label.append(name);
    button.append(label);
    button.title = folder.path;
    button.addEventListener('click', () => {
      $('folderPicker').close();
      folderPickerChoose(folder);
    });
    const item = document.createElement('li');
    item.append(button);
    const parentItem = query ? null : branches.get(folder.parentId);
    if (parentItem) {
      let children = parentItem.querySelector(':scope > ul');
      if (!children) {
        children = document.createElement('ul');
        children.classList.toggle('folder-picker-deep', folder.depth > 8);
        parentItem.append(children);
      }
      children.append(item);
    } else {
      choices.append(item);
    }
    branches.set(folder.id, item);
  }
  $('folderPickerList').replaceChildren(choices);
  if (!choices.childElementCount) $('folderPickerList').textContent = t('找不到可移入的資料夾');
}

$('folderPickerSearch').addEventListener('input', renderFolderPicker);

function pickFolder(title, source = null) {
  const dialog = $('folderPicker');
  if (dialog.open) return Promise.resolve(null);
  folderPickerSource = source;
  $('folderPickerTitle').textContent = title;
  $('folderPickerSearch').value = '';
  return new Promise((resolve) => {
    folderPickerChoose = resolve;
    dialog.addEventListener('close', () => resolve(null), { once: true });
    renderFolderPicker();
    dialog.showModal();
  });
}
let draggedFolder = null;
let dropRow = null;

function clearFolderDropMarker() {
  dropRow?.classList.remove('folder-drop-before', 'folder-drop-after');
  dropRow = null;
}

folderList.addEventListener('dragstart', (event) => {
  const handle = event.target.closest('.folder-drag-handle');
  if (!handle || folderLevelMovePending) {
    event.preventDefault();
    return;
  }
  draggedFolder = previewFolderOrder().find((folder) => folder.id === handle.closest('[data-folder-row]').dataset.folderRow);
  if (!draggedFolder) return;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', draggedFolder.id);
});

function getFolderDropTarget(event) {
  const row = event.target.closest('[data-folder-row]');
  const folder = renderedFolders.find((item) => item.id === row?.dataset.folderRow);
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
  return folderMoveDraft?.moves.reduce(previewFolderMove, chromeFolders) ?? chromeFolders;
}

function previewFolderMove(folders, { folderId, targetParentId, anchorId, afterAnchor }) {
  const source = folders.find((folder) => folder.id === folderId);
  const target = folders.find((folder) => folder.id === targetParentId);
  if (!source || !target) return folders;

  const children = new Map();
  for (const folder of folders) {
    if (folder.id === folderId) continue;
    if (!children.has(folder.parentId)) children.set(folder.parentId, []);
    children.get(folder.parentId).push(folder);
  }
  const siblings = children.get(targetParentId) || [];
  const anchorIndex = siblings.findIndex((folder) => folder.id === anchorId);
  if (anchorId && anchorIndex < 0) return folders;
  siblings.splice(anchorId ? anchorIndex + Number(afterAnchor) : siblings.length, 0, {
    ...source,
    parentId: targetParentId,
  });
  children.set(targetParentId, siblings);

  const ordered = [];
  function walk(parentId, depth, parentPath = '') {
    for (const folder of children.get(parentId) || []) {
      const path = parentPath ? `${parentPath} / ${folder.title}` : folder.path;
      ordered.push({ ...folder, path, depth, directSubfolders: children.get(folder.id)?.length || 0 });
      walk(folder.id, depth + 1, path);
    }
  }
  walk('0', 0);
  return ordered.length === folders.length ? ordered : folders;
}

let renderedFolders = [];

function renderFoldersView() {
  populateChromeFolderSelects();
  updateSyncPreview();

  const container = $('chromeFolderTreeList');
  if (!container) return;

  if (chromeFolders.length === 0) {
    container.innerHTML = '<div class="muted">無法讀取瀏覽器資料夾，請點擊重新整理。</div>';
    return;
  }

  const displayFolders = renderedFolders = previewFolderOrder();
  const movedIds = new Set(folderMoveDraft?.moves.map(({ folderId }) => folderId));
  const foldersById = new Map(displayFolders.map((folder) => [folder.id, folder]));
  const siblings = new Map();
  for (const folder of displayFolders) {
    if (!siblings.has(folder.parentId)) siblings.set(folder.parentId, []);
    siblings.get(folder.parentId).push(folder);
  }
  const focusedId = document.activeElement?.closest('[data-folder-row]')?.dataset.folderRow;
  const scroll = container.scrollTop;
  const hiddenIds = new Set();
  container.innerHTML = displayFolders
    .map((f) => {
      const peers = siblings.get(f.parentId);
      const position = peers.indexOf(f);
      const previousSibling = peers[position - 1];
      const nextSibling = peers[position + 1];
      if (hiddenIds.has(f.parentId) || collapsedFolderIds.has(f.parentId)) {
        hiddenIds.add(f.id);
        return '';
      }
      const grandparent = foldersById.get(foldersById.get(f.parentId)?.parentId);
      const expanded = !collapsedFolderIds.has(f.id);
      const depth = Math.min(10, f.depth || 0);
      const icon = (name) => `<svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#${name}"></use></svg>`;
      const counts = t('{bookmarks} 筆書籤 / {folders} 個子資料夾', { bookmarks: f.directBookmarks, folders: f.directSubfolders });
      const levelButton = (direction, target, label, anchor = null) => `
        <button type="button" class="folder-row-control btn-fld-level"
          data-id="${escapeHtml(f.id)}" data-direction="${direction}" data-target="${escapeHtml(target?.id || '')}"
          data-anchor="${escapeHtml(anchor?.id || '')}"
          aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" ${target ? '' : 'disabled'}>${direction}</button>
      `;
      const actionsHtml = f.isSystem
        ? `<span class="folder-root" title="${escapeHtml(t('系統根目錄'))}">${icon('lock')}<span class="visually-hidden">${escapeHtml(t('系統根目錄'))}</span></span>`
        : `
          ${levelButton('↑', previousSibling ? foldersById.get(f.parentId) : null, t('上移'), previousSibling)}
          ${levelButton('↓', nextSibling ? foldersById.get(f.parentId) : null, t('下移'), nextSibling)}
          ${levelButton('←', grandparent, grandparent ? `升一層到「${grandparent.path}」` : '已在最高可移動層級')}
          ${levelButton('→', previousSibling, previousSibling ? `降一層到「${previousSibling.path}」` : '上方沒有同層資料夾')}
          <button type="button" class="folder-row-control btn-fld-rename" aria-label="${escapeHtml(t('改名'))}" title="${escapeHtml(t('改名'))}" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}">${icon('edit')}</button>
          <button type="button" class="folder-row-control btn-fld-move" aria-label="${escapeHtml(t('移動'))}" title="${escapeHtml(t('移動'))}" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}">${icon('folder-move')}</button>
          <button type="button" class="folder-row-control btn-fld-delete" aria-label="${escapeHtml(t('刪除'))}" title="${escapeHtml(t('刪除'))}" data-id="${escapeHtml(f.id)}" data-title="${escapeHtml(f.title)}" data-count="${f.directBookmarks + f.directSubfolders}">${icon('bin')}</button>
        `;

      return `
        <div class="folder-tree-row${movedIds.has(f.id) ? ' folder-row-preview' : ''}" tabindex="0" data-folder-row="${escapeHtml(f.id)}"
          title="${escapeHtml(f.path)}" style="--folder-depth:${depth}" ${f.isSystem ? 'data-root' : ''}>
          <div class="folder-tree-info">
            <div class="folder-tree-title">
              ${f.directSubfolders ? `<button type="button" class="folder-row-control btn-fld-toggle"
                data-id="${escapeHtml(f.id)}" aria-expanded="${expanded}"
                aria-label="${escapeHtml(t(expanded ? '收合 {name}' : '展開 {name}', { name: f.title }))}"
                title="${escapeHtml(t(expanded ? '收合 {name}' : '展開 {name}', { name: f.title }))}">${icon('chevron')}</button>` : '<span class="folder-tree-spacer"></span>'}
              <button type="button" class="link-button btn-fld-browse" data-path="${escapeHtml(f.path)}">
                <span class="folder-card-icon">${icon('folder')}</span>
                <span class="folder-card-copy">
                  <span class="folder-card-name">${escapeHtml(f.title)}</span>
                  <span class="folder-card-count">${escapeHtml(counts)}</span>
                </span>
              </button>
            </div>
          </div>
          <div class="folder-tree-actions">
            ${f.isSystem ? '' : '<span class="folder-drag-handle" draggable="true" title="按住並拖曳以調整同層順序"><svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#grip"></use></svg></span>'}
            ${actionsHtml}
          </div>
        </div>
      `;
    })
    .join('');
  container.scrollTop = scroll;
  const rows = [...container.querySelectorAll('[data-folder-row]')];
  if (focusedId) rows.find((row) => row.dataset.folderRow === focusedId)?.focus({ preventScroll: true });

  container.querySelectorAll('.btn-fld-browse').forEach((button) => {
    button.addEventListener('click', () => browseFolderCategory(button.dataset.path));
  });
  container.querySelectorAll('.btn-fld-toggle').forEach((button) => {
    button.addEventListener('click', () => {
      const { id } = button.dataset;
      if (!collapsedFolderIds.delete(id)) collapsedFolderIds.add(id);
      renderFoldersView();
      [...container.querySelectorAll('.btn-fld-toggle')]
        .find((element) => element.dataset.id === id)?.focus();
    });
  });
  function moveFromButton(button) {
    const anchor = foldersById.get(button.dataset.anchor);
    requestFolderMove(button.dataset.id, button.dataset.target, anchor
      ? { folder: anchor, after: button.dataset.direction === '↓' } : null);
  }
  container.querySelectorAll('.btn-fld-level').forEach((button) => {
    button.addEventListener('click', () => moveFromButton(button));
  });
  rows.forEach((row, index) => {
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || event.repeat || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.ctrlKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        rows[index + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
        return;
      }
      if (event.ctrlKey) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        row.querySelector(event.key === 'Enter' ? '.btn-fld-browse' : '.btn-fld-toggle')?.click();
        return;
      }
      const direction = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }[event.key];
      if (!direction) return;
      const button = row.querySelector(`[data-direction="${direction}"]:enabled`);
      if (!button) return;
      event.preventDefault();
      moveFromButton(button);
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
    btn.addEventListener('click', async () => {
      if (folderLevelMovePending) return;
      const source = foldersById.get(btn.dataset.id);
      if (!source) return;
      const destination = await pickFolder(`將「${source.path}」移到哪裡？`, source);
      if (destination) requestFolderMove(source.id, destination.id);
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
  if (folderLevelMovePending) return;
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

function confirmBrowserReplacement(plan, path) {
  const dialog = $('replaceBookmarksDialog');
  const confirmed = $('replaceBackupConfirmed');
  const button = $('confirmBrowserReplacement');
  confirmed.checked = false;
  confirmed.disabled = true;
  button.disabled = true;
  dialog.returnValue = 'cancel';
  $('replaceBookmarksSummary').textContent = `建立 ${plan.count} 筆新版書籤至「${path}」，再移除目前瀏覽器中的 ${plan.oldBookmarkCount} 筆可替換舊書籤。`;
  $('downloadBrowserBackup').onclick = () => {
    downloadFile(plan.backupHtml, 'text/html;charset=utf-8', `browser-bookmarks-before-replace-${Date.now()}.html`);
    confirmed.disabled = false;
  };
  confirmed.onchange = () => { button.disabled = !confirmed.checked; };
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'replace' && confirmed.checked), { once: true });
    dialog.showModal();
  });
}

$('syncActionMode').addEventListener('change', updateSyncPreview);
$('btnRunSyncToChrome').addEventListener('click', async () => {
  if (folderLevelMovePending) return;
  const targetParentId = $('syncTargetParent').value;
  const newRootFolderName = $('syncNewRootName').value.trim();
  const filterMode = $('syncFilterMode').value;
  const categoryFilter = $('syncCategoryFilter').value;
  const groupBy = $('syncGroupBy').value;
  const actionMode = $('syncActionMode').value;

  const btn = $('btnRunSyncToChrome');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = ' 正在寫回瀏覽器書籤...';
  try {
    const options = {
      targetParentId,
      newRootFolderName,
      filterMode,
      categoryFilter,
      groupBy,
      actionMode,
      categoryPaths: groupBy === 'category'
        ? Object.fromEntries(reconcileCategoryTree(currentCategoryNames(), categoryTreeState.saved)
          .map(({ name }, _, rows) => [name, categoryPath(rows, name)]))
        : undefined,
    };
    const plan = await sendBg(MSG_TYPE.SYNC_TO_CHROME_BOOKMARKS, { ...options, previewOnly: true });
    if (actionMode === 'replace_all') {
      const path = newRootFolderName ? `${plan.path} / ${newRootFolderName}` : plan.path;
      if (!await confirmBrowserReplacement(plan, path)) return;
      btn.textContent = '正在建立新版並替換舊書籤…';
      const data = await sendBg(MSG_TYPE.SYNC_TO_CHROME_BOOKMARKS, {
        ...options, previewToken: plan.token, replacementConfirmation: '替換全部書籤',
      });
      chromeFolders = data.folders || chromeFolders;
      applyFullState(data);
      const result = data.completed
        ? `全量替換完成，已建立 ${data.createdBookmarks} 筆新版書籤。`
        : `替換未完整完成，已建立 ${data.createdBookmarks} 筆新版書籤。 ${data.failures.map(({ title, reason }) => `${title}：${reason}`).join('；')}`;
      $('syncPreviewBox').textContent = result;
      showToast(result);
      return;
    }
    const modeDesc = actionMode === 'copy_new' ? '複製建立，可能產生副本' : '移動現有書籤並補建外部匯入書籤';
    const path = newRootFolderName ? `${plan.path} / ${newRootFolderName}` : plan.path;
    if (!confirm(`套用 ${plan.count} 筆至「${path}」？\n${groupBy === 'folder' ? '保留原始路徑' : '依分類分組'}；${modeDesc}。此操作無法一鍵復原，可先取消並備份。`)) return;
    const data = await sendBg(MSG_TYPE.SYNC_TO_CHROME_BOOKMARKS, { ...options, previewToken: plan.token });
    chromeFolders = data.folders || chromeFolders;
    applyFullState(data);
    const result = `移動 ${data.movedCount} 筆，新增 ${data.createdBookmarks} 筆，失敗 ${data.failures?.length || 0} 筆。`;
    $('syncPreviewBox').textContent = result + (data.failures || []).map(({ title, reason }) => ` ${title}：${reason}`).join('；');
    showToast(result);
  } catch (err) {
    showToast(`寫回失敗：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '預覽並套用至瀏覽器';
  }
});

// ============================================================
// VIEW 4: DEAD LINK CLEANUP ZONE
// ============================================================
function getCleanupRecords() {
  return (state.records || []).filter((r) => {
    if (r.skip_scan || r.check_result === CHECK_RESULT.VALID || r.check_result === CHECK_RESULT.UNCHECKED) return false;
    if (cleanupFilter !== 'ALL_BAD' && r.check_result !== cleanupFilter) return false;
    return true;
  });
}

function renderCleanupTable() {
  const items = getCleanupRecords();
  const tbody = $('cleanupTbody');

  if (items.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:36px">目前此篩選條件下無任何失效或異常連結 <svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#check"></use></svg></td></tr>';
    $('chkCleanupAll').checked = false;
    return;
  }

  tbody.innerHTML = items
    .map((rec) => {
      const meta = CHECK_RESULT_META[rec.check_result] || CHECK_RESULT_META.DEAD_UNREACHABLE;
      const checked = cleanupSelectedIds.has(rec.id) ? 'checked' : '';
      const srcBadge = rec.source === 'chrome_bookmarks' ? '<svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#globe"></use></svg> 瀏覽器書籤' : '<svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#folder"></use></svg> HTML 匯入';
      const wbLink = rec.wayback_fallback_url
        ? `<div style="margin-top:4px"><a class="wayback-link" href="${escapeHtml(rec.wayback_fallback_url)}" target="_blank" rel="noopener"><svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#clock"></use></svg> Wayback Machine 歷史快照存檔</a></div>`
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
            <div class="muted" style="margin-top:2px"><svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#folder"></use></svg> ${escapeHtml(rec.folder_path)}</div>
          </td>
          <td class="col-status">
            <span class="status-pill" data-check-result="${escapeHtml(rec.check_result)}" title="${escapeHtml(t(meta.hint))} (${escapeHtml(rec.check_result)})">${escapeHtml(t(meta.label))}</span>
            <div class="muted" style="margin-top:3px">${escapeHtml(meta.hint)}</div>
          </td>
          <td class="col-actions">
            <div class="row-actions">
              <button class="btn btn-outline btn-sm btn-cl-edit" data-id="${escapeHtml(rec.id)}">檢視</button>
              <button class="btn btn-ghost btn-sm btn-cl-recheck" data-id="${escapeHtml(rec.id)}" title="重新檢測"><svg class="ui-icon" aria-hidden="true"><use href="icons/interface.svg#refresh"></use></svg></button>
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
  const button = $('cleanupBtnDeleteChrome');
  if (button.disabled) return;
  const ids = [...cleanupSelectedIds];
  if (!ids.length) return showToast('請先勾選要清理的項目');
  const linked = state.records.filter((record) => cleanupSelectedIds.has(record.id) && record.chrome_bookmark_id).length;
  if (!linked) return showToast('所選記錄未連結瀏覽器書籤，可改用「從工作台移除」');
  if (!confirm(`所選 ${ids.length} 筆中有 ${linked} 筆已連結瀏覽器書籤。要永久刪除這些實際書籤嗎？此操作無法復原，可先取消並備份。`)) return;
  button.disabled = true;
  try {
    const data = await sendBg(MSG_TYPE.DELETE_FROM_CHROME_BOOKMARKS, { ids });
    cleanupSelectedIds = new Set(data.failures.map(({ id }) => id));
    applyFullState(data);
    $('cleanupActionResult').textContent = `已刪除 ${data.removedFromChrome} 筆；未刪除 ${data.failures.length} 筆。 ${[...new Set(data.failures.map(({ reason }) => reason))].join('、')}`;
  } catch (error) {
    $('cleanupActionResult').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

// ============================================================
// Import / Scan / Export / Settings / Drawer Handlers
// ============================================================
function beginImport(mode) {
  if (importBusy) return false;
  if (state.job?.status === 'running' || state.job?.activeUrls?.length) {
    showToast('請先暫停檢測並等候目前請求結束，再匯入書籤');
    return false;
  }
  if (mode === 'replace' && state.records.length) {
    if (!confirm('取代會清除目前的工作台書籤，不會刪除瀏覽器書籤。可先取消並從「匯出／匯入報表」備份 JSON。要繼續嗎？')) return false;
    if (!confirm('確認取代全部工作台書籤？此操作無法復原。')) return false;
  }
  if (mode === 'sync' && state.records.length &&
      !confirm('同步會移除已不在瀏覽器中的舊工作台記錄，並更新書籤名稱與資料夾。可辨識的記錄會保留編輯資料；瀏覽器中的書籤不受影響。可先取消並匯出 JSON 備份。要繼續嗎？')) return false;
  importBusy = true;
  $('importResultText').textContent = '正在匯入…';
  $('importResult').classList.remove('hidden');
  $('importStartScan').disabled = true;
  $('importBrowse').disabled = true;
  $('importGoWriteback').classList.add('hidden');
  return true;
}

function finishImport(message, success, canWriteBack = false) {
  importBusy = false;
  switchView('all');
  $('importResultText').textContent = message;
  $('importStartScan').disabled = !success || !state.records.some((record) => !record.skip_scan && record.check_result === CHECK_RESULT.UNCHECKED);
  $('importBrowse').disabled = false;
  $('importGoWriteback').classList.toggle('hidden', !canWriteBack);
}

$('quickStartButton').addEventListener('click', () => switchView('home'));
$('homeExportBookmarks').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const tree = await chrome.bookmarks.getTree();
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('_');
    await downloadFile(exportBrowserTree(tree, state.records), 'text/html;charset=utf-8', `bookmarks_${date}.html`);
  } catch (error) {
    showToast(t('無法下載書籤 HTML：{message}', { message: error.message }));
  } finally {
    button.disabled = false;
  }
});
$('homeCopyPrompt').addEventListener('click', async () => {
  const prompt = $('homeAiPrompt');
  try {
    await navigator.clipboard.writeText(prompt.textContent.trim());
    showToast(t('已複製分類提示詞'));
  } catch {
    prompt.closest('details').open = true;
    const range = document.createRange();
    range.selectNodeContents(prompt);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    showToast(t('請選取並複製提示詞'));
  }
});
function openBrowserWriteback() {
  switchView('folders');
  $('browserWritebackTitle').focus();
}
$('homeOpenBookmarkManager').addEventListener('click', async () => {
  const url = /\bEdg\//.test(navigator.userAgent) ? 'edge://favorites/' : 'chrome://bookmarks/';
  try {
    await chrome.tabs.create({ url });
  } catch {
    showToast(t('請從瀏覽器選單開啟書籤管理員'));
  }
});
$('homeGoImport').addEventListener('click', () => switchView('tasks'));
$('homeGoExport').addEventListener('click', () => openExportModal());
$('homeGoWriteback').addEventListener('click', openBrowserWriteback);
$('importGoWriteback').addEventListener('click', openBrowserWriteback);
$('welcomeReadBookmarks').addEventListener('click', handleBrowserImport);
$('welcomeImportFile').addEventListener('click', () => switchView('tasks'));
$('globalScan').addEventListener('click', () => switchView('tasks'));
$('importStartScan').addEventListener('click', async () => {
  $('importStartScan').disabled = true;
  await startScan();
});
$('importBrowse').addEventListener('click', () => {
  $('importResult').classList.add('hidden');
  switchView('all');
});

async function handleHtmlImport(file) {
  if (!file) return;
  const mergeMode = $('browserHtmlImportMode').value;
  if (!beginImport(mergeMode)) return;
  try {
    const html = await file.text();
    if (!html.trim()) throw new Error('檔案是空的，請選擇瀏覽器匯出的 HTML 書籤檔');
    const data = await sendBg(MSG_TYPE.IMPORT_BOOKMARKS_HTML, { html, fileName: file.name, mergeMode });
    selectedIds.clear();
    cleanupSelectedIds.clear();
    applyFullState(data);
    finishImport(`已從 ${file.name} 匯入 ${data.importedCount} 筆，目前工作台共 ${data.records.length} 筆書籤。`, true, true);
  } catch (err) {
    finishImport(`匯入失敗：${err.message}`, false);
  }
}

async function handleBrowserImport(event) {
  const mergeMode = event?.currentTarget?.id === 'taskBtnBrowserSync'
    ? 'sync'
    : !state.records.length ? 'replace' : $('browserHtmlImportMode').value;
  if (!beginImport(mergeMode)) return;
  try {
    const data = await sendBg(MSG_TYPE.IMPORT_BROWSER_BOOKMARKS, { mergeMode });
    selectedIds.clear();
    cleanupSelectedIds.clear();
    applyFullState(data);
    const merged = mergeMode === 'sync'
      ? `移除舊工作台記錄 ${data.removedCount} 筆，`
      : data.mergedDuplicateCount ? `合併工作台重複記錄 ${data.mergedDuplicateCount} 筆，` : '';
    const ignored = data.ignoredCount ? `，依網址格式及去重設定略過 ${data.ignoredCount} 筆` : '';
    finishImport(`本次讀取 ${data.readCount} 筆瀏覽器書籤，新增 ${data.importedCount} 筆，已在工作台 ${data.alreadyPresentCount} 筆${ignored}；${merged}目前工作台共 ${data.records.length} 筆。`, true);
  } catch (err) {
    finishImport(`讀取失敗：${err.message}`, false);
  }
}

async function handleStructuredDataImport(file, mergeModeOverride = null) {
  if (!file) return;
  const mergeMode = mergeModeOverride || $('importMergeMode')?.value || 'merge_update';
  if (!beginImport(mergeMode)) return;
  try {
    const text = await file.text();
    if (!text.trim()) throw new Error('檔案是空的，請重新選擇 CSV 或 JSON 報表');
    const isCsv = /\.csv$/i.test(file.name) || (file.type && file.type.includes('csv'));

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
    const conflicts = data.conflicts || [];
    const conflictNote = conflicts.length
      ? `；略過 ${conflicts.length} 筆配對衝突。 ${conflicts.slice(0, 3).map(({ title, reason }) => `${title}：${reason}`).join('；')}${conflicts.length > 3 ? '…' : ''}`
      : '';
    finishImport(`已處理 ${file.name}（${detail}）${cfgNote}${conflictNote}`, true, data.importedCount > 0);
  } catch (err) {
    closeExportModal();
    finishImport(`匯入失敗：${err.message}`, false);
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
$('taskBtnBrowserSync').addEventListener('click', handleBrowserImport);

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
  try {
    await sendBg(MSG_TYPE.PAUSE_SCAN);
    await refreshAll();
    showToast(state.job?.activeUrls?.length ? '已停止排入新項目，正在等待進行中的請求結束' : '已暫停並保存進度');
  } catch (error) {
    showToast(error.message);
  }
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
  if (!confirm('清空工作台會移除工作台書籤與檢測進度，瀏覽器書籤和設定會保留。可先取消並匯出 JSON 備份。')) return;
  if (!confirm('確認清空工作台？此操作無法復原。')) return;
  try {
    const data = await sendBg(MSG_TYPE.RESET_ALL_DATA);
    selectedIds.clear();
    cleanupSelectedIds.clear();
    applyFullState(data);
    showToast('已清空工作台書籤與檢測進度');
  } catch (error) {
    showToast(error.message);
  }
});

// Export Modal
function openExportModal(scope = 'all') {
  $('expRecordScope').value = scope;
  if (scope === 'selected') {
    $('expFilterMode').value = 'all';
    $('expCategoryFilter').value = 'all';
  }
  $('exportModalBackdrop').classList.remove('hidden');
  $('exportModal').classList.remove('hidden');
}
function closeExportModal() {
  $('exportModalBackdrop').classList.add('hidden');
  $('exportModal').classList.add('hidden');
}

$('topBtnOpenExport').addEventListener('click', () => openExportModal());
$('btnCloseExportModal').addEventListener('click', closeExportModal);
$('exportModalBackdrop').addEventListener('click', closeExportModal);

document.querySelectorAll('.export-tile').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (state.records.length === 0) return showToast('目前沒有可匯出的書籤資料');
    const scope = $('expRecordScope').value;
    const ids = scope === 'selected' ? [...selectedIds]
      : scope === 'filtered' ? getFilteredAndSortedRecords().map(({ id }) => id) : undefined;
    if (ids && !ids.length) return showToast('所選範圍沒有可匯出的書籤');
    try {
      const { content, mimeType, filename } = await sendBg(MSG_TYPE.EXPORT_DATA, {
        format: btn.dataset.exportFormat,
        filterMode: $('expFilterMode').value,
        ids,
        categoryFilter: $('expCategoryFilter').value,
        groupBy: $('expGroupBy').value,
        includeWorkspaceConfig: Boolean($('expIncludeWorkspaceConfig')?.checked),
      });
      downloadFile(content, mimeType, filename);
      closeExportModal();
      showToast(`已開始下載 ${filename}`);
    } catch (err) {
      showToast(`匯出失敗：${err.message}`);
    }
  });
});

// Record Detail Drawer
function openDrawer(id) {
  if (drawerBusy || (!$('recordDrawer').classList.contains('hidden') && drawerDirty() &&
      !confirm('尚有未儲存變更。要放棄並開啟書籤嗎？'))) return;
  const rec = state.records.find((r) => r.id === id);
  if (!rec) return;
  const meta = CHECK_RESULT_META[rec.check_result] || CHECK_RESULT_META.UNCHECKED;

  $('edId').value = rec.id;
  $('edStatusBadge').textContent = `${t(meta.label)} · ${t(meta.hint)}`;
  $('edStatusBadge').dataset.checkResult = rec.check_result;
  $('edHttpStatus').textContent = rec.http_status
    ? `HTTP ${rec.http_status}`
    : t('（未取得 HTTP 回應）');
  $('edPageTitle').textContent = rec.page_title || t('（無）');
  $('edSource').textContent = t(rec.source === 'chrome_bookmarks' ? '瀏覽器現有書籤' : '外部 HTML 匯入');
  $('edCheckedAt').textContent = rec.checked_at || t('尚未檢測');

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

  $('edSummary').textContent = rec.extracted_summary || t('（無摘要內容）');
  $('edTitle').value = rec.bookmark_title || '';
  $('edUrl').value = rec.original_url || '';
  $('edFolder').value = rec.folder_path || '未分類';
  $('edCategory').value = rec.category || '未分類';
  $('edTags').value = (rec.tags || []).join(', ');
  $('edSkipScan').checked = Boolean(rec.skip_scan);
  $('btnDrawerRecheck').disabled = Boolean(rec.skip_scan);
  $('edNotes').value = rec.notes || '';
  $('edSyncChromeRow').classList.toggle('hidden', !rec.chrome_bookmark_id);
  $('edSyncChrome').checked = false;

  drawerTrigger = document.activeElement;
  drawerBaseline = drawerFingerprint();
  updateDrawerSave();
  $('drawerBackdrop').classList.remove('hidden');
  $('recordDrawer').classList.remove('hidden');
  $('edTitle').focus();
}

function drawerFingerprint() {
  return JSON.stringify([
    ...['edTitle', 'edUrl', 'edFolder', 'edCategory', 'edTags', 'edNotes'].map((id) => $(id).value),
    $('edSkipScan').checked,
    $('edSyncChrome').checked,
  ]);
}

function drawerDirty() {
  return drawerFingerprint() !== drawerBaseline;
}

function updateDrawerSave() {
  $('btnDrawerSave').disabled = drawerBusy || !drawerDirty();
}

function closeDrawer(force = false) {
  if (force !== true && (drawerBusy || (drawerDirty() && !confirm('要放棄未儲存的變更嗎？')))) return;
  $('drawerBackdrop').classList.add('hidden');
  $('recordDrawer').classList.add('hidden');
  drawerTrigger?.focus();
}
$('btnCloseDrawer').addEventListener('click', closeDrawer);
$('drawerBackdrop').addEventListener('click', closeDrawer);
$('recordDrawer').addEventListener('input', updateDrawerSave);
$('recordDrawer').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer();
});
window.addEventListener('beforeunload', (event) => {
  if (!folderMoveDraft && ($('recordDrawer').classList.contains('hidden') || !drawerDirty())) return;
  event.preventDefault();
  event.returnValue = '';
});

$('btnDrawerSave').addEventListener('click', async () => {
  if (drawerBusy || !drawerDirty()) return;
  const id = $('edId').value;
  const tags = normalizeTags([$('edTags').value]);
  drawerBusy = true;
  updateDrawerSave();
  try {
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
      skip_scan: $('edSkipScan').checked,
    },
  });
    applyFullState(data);
    closeDrawer(true);
    showToast(data.browserSync === 'failed' || data.browserSync === 'unlinked'
      ? '已儲存工作台變更，瀏覽器書籤未更新'
      : '已儲存變更');
  } catch (error) {
    showToast(`儲存失敗：${error.message}`);
  } finally {
    drawerBusy = false;
    updateDrawerSave();
  }
});

$('btnDrawerMoveFolder').addEventListener('click', async () => {
  const id = $('edId').value;
  if (!id || drawerBusy) return;
  if (drawerDirty()) return showToast('請先儲存或放棄書籤編輯，再移動資料夾');
  const destination = await pickFolder(`選擇目的地（目前：${$('edFolder').value}）`);
  const targetFolderId = destination?.id;
  if (!destination || !confirm(`將這筆書籤移至「${destination.path}」？這會修改瀏覽器書籤位置。`)) return;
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
function showFocusedRecord(uid) {
  const record = state.records.find(({ record_uid }) => record_uid === uid);
  if (record) {
    switchView('all');
    if (currentView === 'all') openDrawer(record.id);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === MSG_TYPE.OPEN_DASHBOARD && message.focusExisting) {
    showFocusedRecord(message.focusRecordUid);
    return;
  }
  if (message?.type !== MSG_TYPE.STATE_UPDATED) return;
  const payload = message.payload || {};
  if (payload.refreshRecords) {
    refreshAll().catch((err) => showToast(`重新整理失敗：${err.message}`));
    return;
  }
  const prevStatus = state.job?.status;
  state.job = payload.job || state.job;
  state.summary = payload.summary || state.summary;
  state.settings = payload.settings || state.settings;

  if (prevStatus === 'running' && state.job?.status === 'completed') {
    showToast(` 【${state.job.runLabel || '批次檢測'}】已完成！（共 ${state.job.batchCompleted || state.job.checkedCount} 筆）`);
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

refreshAll().then(() => showFocusedRecord(new URLSearchParams(location.search).get('focus')))
  .catch((err) => showToast(`初始化失敗：${err.message}`));
