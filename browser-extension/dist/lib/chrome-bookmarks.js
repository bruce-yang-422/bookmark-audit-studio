import { categoryFolderSegments } from './category-tree.js';

/**
 * Chrome Bookmarks Tree & Folder Helpers.
 * Pure tree utilities can be unit-tested in Node; Chrome API functions run inside MV3 Service Worker.
 */

const SYSTEM_ROOT_IDS = new Set(['0', '1', '2', '3']);

export function reconcileBrowserBookmarks(existing, incoming) {
  const liveIds = new Set(incoming.map(({ chrome_bookmark_id }) => String(chrome_bookmark_id)));
  const liveUrlCounts = new Map();
  for (const { original_url } of incoming) {
    liveUrlCounts.set(original_url, (liveUrlCounts.get(original_url) || 0) + 1);
  }

  const localOnly = existing.filter((record) => !record.chrome_bookmark_id && record.source !== 'chrome_bookmarks');
  const exactById = new Map();
  const staleByUrl = new Map();
  const quality = (record) => (record.category_locked || record.tags?.length || record.notes ? 2 : 0)
    + (record.checked_at ? 1 : 0);
  for (const record of existing) {
    if (!record.chrome_bookmark_id && record.source !== 'chrome_bookmarks') continue;
    const id = String(record.chrome_bookmark_id);
    const isLive = liveIds.has(id);
    const index = isLive ? exactById : staleByUrl;
    const key = isLive ? JSON.stringify([id, record.original_url]) : record.original_url;
    const matches = index.get(key) || [];
    matches.push(record);
    index.set(key, matches);
  }

  const additions = [];
  const linked = incoming.map((record) => {
    const exact = exactById.get(JSON.stringify([String(record.chrome_bookmark_id), record.original_url])) || [];
    const stale = staleByUrl.get(record.original_url) || [];
    const candidates = [...exact];
    if (liveUrlCounts.get(record.original_url) === 1 && stale.length === 1) candidates.push(stale[0]);
    candidates.sort((a, b) => quality(b) - quality(a) || (b.checked_at || '').localeCompare(a.checked_at || ''));
    const match = candidates[0];
    if (!match) {
      additions.push(record);
      return record;
    }
    return {
      ...match,
      source: record.source,
      chrome_bookmark_id: record.chrome_bookmark_id,
      bookmark_title: record.bookmark_title,
      folder_path: record.folder_path,
    };
  });
  const records = [...localOnly, ...linked];
  return { records, additions, removedCount: existing.length + additions.length - records.length };
}

export function planBrowserBookmarkImport(existing, incoming) {
  const keyFor = (record) => record.chrome_bookmark_id && JSON.stringify([
    String(record.chrome_bookmark_id), record.original_url,
  ]);
  const incomingKeys = new Set(incoming.map(keyFor).filter(Boolean));
  const matches = new Set();
  const unique = new Map();
  const duplicateIds = new Set();

  for (const record of existing) {
    const key = keyFor(record);
    if (!key || !incomingKeys.has(key)) continue;
    matches.add(key);
    const fingerprint = JSON.stringify([
      key, record.bookmark_title, record.folder_path, record.category, Boolean(record.category_locked),
      [...(record.tags || [])].sort(), record.notes || '',
    ]);
    const previous = unique.get(fingerprint);
    if (!previous) {
      unique.set(fingerprint, record);
    } else if ((record.checked_at || '') > (previous.checked_at || '')) {
      duplicateIds.add(previous.id);
      unique.set(fingerprint, record);
    } else {
      duplicateIds.add(record.id);
    }
  }

  return {
    additions: incoming.filter((record) => !matches.has(keyFor(record))),
    duplicateIds,
  };
}

/**
 * Flatten chrome.bookmarks.getTree() into an ordered list of folder descriptors.
 */
export function extractChromeFolders(treeNodes) {
  const folders = [];

  function walk(nodes, pathStack, depth) {
    for (const node of nodes || []) {
      if (node.url) continue; // skip leaf bookmarks
      const isRootContainer = node.id === '0';
      const title = (node.title || '').trim();
      const nextPath = !isRootContainer && title ? [...pathStack, title] : pathStack;

      if (!isRootContainer) {
        const children = Array.isArray(node.children) ? node.children : [];
        const directBookmarks = children.filter((c) => Boolean(c.url)).length;
        const directSubfolders = children.filter((c) => !c.url).length;
        const isSystem = SYSTEM_ROOT_IDS.has(String(node.id)) || Boolean(node.unmodifiable);

        folders.push({
          id: String(node.id),
          index: node.index,
          parentId: node.parentId ? String(node.parentId) : '0',
          title: title || '未命名資料夾',
          path: nextPath.join(' / ') || '根目錄',
          depth,
          directBookmarks,
          directSubfolders,
          isSystem,
        });
      }

      if (Array.isArray(node.children)) {
        walk(node.children, nextPath, isRootContainer ? 0 : depth + 1);
      }
    }
  }

  walk(treeNodes, [], 0);
  return folders;
}

/**
 * Guard against moving a folder into itself or one of its own descendants.
 */
export function isDescendantFolder(folders, candidateParentId, movingFolderId) {
  if (String(candidateParentId) === String(movingFolderId)) return true;
  const byId = new Map((folders || []).map((f) => [String(f.id), f]));
  let cur = byId.get(String(candidateParentId));
  let guard = 0;
  while (cur && guard < 100) {
    if (String(cur.parentId) === String(movingFolderId)) return true;
    cur = byId.get(String(cur.parentId));
    guard++;
  }
  return false;
}

/**
 * Parse a bookmark folder path string (e.g. "書籤列 / AI 工具 / 常用") into clean folder segments,
 * stripping leading browser root names if present.
 */
export function splitFolderSegments(pathStr) {
  const roots = new Set(['書籤列', 'Bookmarks Bar', '其他書籤', 'Other Bookmarks', '行動版書籤', 'Mobile Bookmarks']);
  const parts = String(pathStr || '')
    .split(' / ')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 0 && roots.has(parts[0])) {
    return parts.slice(1);
  }
  return parts.length > 0 ? parts : ['未分類'];
}

const folderOrder = new Intl.Collator('zh-Hant', { numeric: true });

export function planBookmarkPlacements(records, groupBy, categoryPaths) {
  return records.map((record) => ({
    record,
    segments: groupBy === 'folder'
      ? splitFolderSegments(record.folder_path)
      : categoryFolderSegments(record.category, categoryPaths),
  })).sort((a, b) => {
    const depth = Math.min(a.segments.length, b.segments.length);
    for (let i = 0; i < depth; i++) {
      const order = folderOrder.compare(a.segments[i], b.segments[i]);
      if (order) return order;
    }
    return a.segments.length - b.segments.length;
  });
}

/**
 * Ensure a nested folder path exists under `parentId` in Chrome bookmarks, returning the leaf folder node.
 */
export async function ensureChromeFolderPath(bookmarksApi, parentId, segments) {
  let currentParentId = String(parentId);
  let createdFolders = 0;

  for (const segName of segments) {
    const cleanName = String(segName || '').trim() || '未分類';
    const children = await bookmarksApi.getChildren(currentParentId);
    const existing = children.find((c) => !c.url && (c.title || '').trim() === cleanName);
    if (existing) {
      currentParentId = String(existing.id);
    } else {
      const created = await bookmarksApi.create({
        parentId: currentParentId,
        title: cleanName,
      });
      currentParentId = String(created.id);
      createdFolders++;
    }
  }

  return { folderId: currentParentId, createdFolders };
}

/**
 * Build a map of Chrome bookmark folderId -> full folder_path string.
 */
export function buildFolderPathMap(folders) {
  const map = new Map();
  for (const f of folders || []) {
    map.set(String(f.id), f.path);
  }
  return map;
}
