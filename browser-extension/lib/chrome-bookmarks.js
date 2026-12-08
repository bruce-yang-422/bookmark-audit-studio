/**
 * Chrome Bookmarks Tree & Folder Helpers.
 * Pure tree utilities can be unit-tested in Node; Chrome API functions run inside MV3 Service Worker.
 */

const SYSTEM_ROOT_IDS = new Set(['0', '1', '2', '3']);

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
    parts.shift();
  }
  return parts.length > 0 ? parts : ['未分類'];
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
