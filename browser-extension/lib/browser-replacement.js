import { ensureChromeFolderPath, planBookmarkPlacements } from './chrome-bookmarks.js';
import { createBookmarkExportIdAllocator } from './import-identity.js';

const protectedNode = (node) => Boolean(node.unmodifiable) || node.folderType === 'managed'
  || (node.children || []).some(protectedNode);
const identity = (node) => [node.id, node.title, node.url, node.children?.map(identity)];
const countBookmarks = (node) => node.url ? 1 : (node.children || []).reduce((sum, child) => sum + countBookmarks(child), 0);

export function replacementPlan(tree, targetId) {
  const roots = tree[0]?.children || [];
  const target = roots.find((root) => root.id === targetId && !root.unmodifiable && root.folderType !== 'managed');
  if (!target) throw new Error('全量替換的目的地必須是瀏覽器的可編輯頂層資料夾');
  const removable = roots
    .filter((root) => !root.unmodifiable && root.folderType !== 'managed')
    .flatMap((root) => root.children || [])
    .filter((node) => !protectedNode(node));
  return { removable, oldBookmarkCount: removable.reduce((sum, node) => sum + countBookmarks(node), 0) };
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function exportBrowserTree(tree, records = []) {
  const keyFor = (id, url) => JSON.stringify([String(id), url]);
  const linkedIds = new Map(records.filter(({ chrome_bookmark_id }) => chrome_bookmark_id)
    .map((record) => [keyFor(record.chrome_bookmark_id, record.original_url), record.id]));
  const exportId = createBookmarkExportIdAllocator(records);
  function render(nodes, depth) {
    const indent = '    '.repeat(depth);
    return nodes.map((node) => {
      if (node.url) {
        const id = exportId(linkedIds.get(keyFor(node.id, node.url)));
        return `${indent}<DT><A HREF="${escapeHtml(node.url)}" DATA-BOOKMARK-ID="${escapeHtml(id)}">${escapeHtml(node.title)}</A>`;
      }
      const toolbar = node.folderType === 'bookmarks-bar' || node.id === '1' ? ' PERSONAL_TOOLBAR_FOLDER="true"' : '';
      return `${indent}<DT><H3${toolbar}>${escapeHtml(node.title)}</H3>\n${indent}<DL><p>\n${render(node.children || [], depth + 1)}\n${indent}</DL><p>`;
    }).join('\n');
  }
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${render(tree[0]?.children || [], 1)}\n</DL><p>\n`;
}

export async function replaceBrowserBookmarks(api, beforeTree, records, { targetId, title = '', groupBy, categoryPaths }) {
  const { removable } = replacementPlan(beforeTree, targetId);
  const staged = await api.create({ parentId: targetId, title: title || '整理後書籤（暫存）' });
  const links = [];
  const failures = [];
  const paths = new Map();
  let createdFolders = 1;
  try {
    for (const { record, segments } of planBookmarkPlacements(records, groupBy, categoryPaths)) {
      const key = JSON.stringify(segments);
      if (!paths.has(key)) {
        const folder = await ensureChromeFolderPath(api, staged.id, segments);
        paths.set(key, folder.folderId);
        createdFolders += folder.createdFolders;
      }
      const url = record.original_url;
      const node = await api.create({ parentId: paths.get(key), title: record.bookmark_title || url, url });
      links.push({ record, node });
    }
    const currentTree = await api.getTree();
    const [currentRoot] = currentTree;
    const currentStage = currentRoot.children.find(({ id }) => id === targetId)?.children
      ?.find(({ id }) => id === staged.id);
    const stagedLinks = new Map();
    function collectLinks(node) {
      if (node.url) stagedLinks.set(node.id, node.url);
      for (const child of node.children || []) collectLinks(child);
    }
    if (currentStage) collectLinks(currentStage);
    if (stagedLinks.size !== links.length || links.some(({ node }) => stagedLinks.get(node.id) !== node.url)) {
      throw new Error('新版資料夾內容已變更，已取消移除舊書籤');
    }
    const oldOnly = {
      ...currentRoot,
      children: currentRoot.children.map((root) => ({
        ...root,
        children: root.children?.filter(({ id }) => id !== staged.id),
      })),
    };
    if (JSON.stringify(identity(oldOnly)) !== JSON.stringify(identity(beforeTree[0]))) {
      throw new Error('建立新版期間，原有書籤已被其他操作改動');
    }
    if (!title) {
      const directBookmarks = new Map(links.map((link) => [link.node.id, link]));
      for (const child of currentStage.children || []) {
        const moved = await api.move(child.id, { parentId: targetId });
        const link = directBookmarks.get(child.id);
        if (link) link.node = moved;
      }
      await api.remove(staged.id);
      createdFolders--;
    }
  } catch (error) {
    failures.push({ title, reason: `${error.message}。舊書籤仍保留，請檢查尚未完成的新版資料夾` });
    return { links: [], failures, removedItems: 0, createdFolders, completed: false };
  }

  let removedItems = 0;
  for (const node of removable) {
    try {
      if (node.url) await api.remove(node.id);
      else await api.removeTree(node.id);
      removedItems++;
    } catch {
      failures.push({ title: node.title, reason: '原有項目無法移除，已停止清除其餘舊項目' });
      break;
    }
  }
  return { links, failures, removedItems, createdFolders, completed: !failures.length };
}
