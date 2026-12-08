import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { normalizeTags, organizeGroups, reviewCounts, selectionOutsideResults } from '../dashboard/query.js';
import { planBookmarkPlacements, planBrowserBookmarkImport, reconcileBrowserBookmarks } from '../lib/chrome-bookmarks.js';
import { suggestBookmarkTags } from '../lib/classifier.js';
import { replaceBrowserBookmarks } from '../lib/browser-replacement.js';
import { categoryFolderSegments, categoryPath, moveCategory, reconcileCategoryTree } from '../lib/category-tree.js';
import { planReportMerge } from '../lib/import-identity.js';
import { buildSidebarTree } from '../dashboard/sidebar-tree.js';
import { coreTranslations } from '../dashboard/core-translations.js';
import { translate } from '../dashboard/ui-messages.js';

assert.deepEqual(suggestBookmarkTags({ folder_path: '書籤列 / GitHub' }), []);
assert.deepEqual(suggestBookmarkTags({
  original_url: 'https://github.com/example',
  folder_path: '書籤列 / Shopee',
  extracted_summary: '此範例示範工作流程自動化。',
}), ['開發工具', '自動化']);

for (const [source, translations] of Object.entries(coreTranslations)) {
  assert.equal(Object.keys(translations).length, 11);
  for (const [locale, localized] of Object.entries(translations)) {
    assert.ok(localized, `${locale}: ${source}`);
    const placeholders = (message) => (message.match(/\{\w+\}/g) || []).sort();
    assert.deepEqual(placeholders(translate(locale, source)), placeholders(source));
  }
}
assert.equal(translate('ko', '正常有效'), '정상');
assert.equal(translate('ja', '關閉'), 'Close');
assert.equal(translate('zh-TW', '開啟網站'), '開啟網站');

const sidebar = buildSidebarTree([
  { id: '1', path: '書籤列', title: '書籤列' },
  { id: '2', parentId: '1', path: '書籤列 / 工具', title: '工具' },
], [{ folder_path: '書籤列 / 工具 / 程式' }]);
assert.equal(sidebar[0].children[0].children[0].name, '程式');
assert.equal(sidebar[0].children[0].children[0].count, 1);

const original = { id: 'bm_1', record_uid: '05346cb5-456c-458c-a7a0-99d1305d7521', original_url: 'https://example.test/a' };
assert.match(planReportMerge([original], [{ id: 'bm_1', original_url: 'https://example.test/b' }])[0].conflict, /record_uid/);
assert.equal(planReportMerge([original], [{ ...original, id: 'bm_42' }])[0].match, original);
assert.match(planReportMerge([original], [{ ...original, original_url: 'https://example.test/b' }])[0].conflict, /網址不同/);
assert.match(planReportMerge([original, { ...original, id: 'bm_2' }], [original])[0].conflict, /多筆/);
import { isBrowserRestrictedUrl, isCertificateOrTlsError } from '../lib/network-diagnostics.js';
import { isLoginOrAuthPage } from '../lib/content-analyzer.js';

assert.equal(isBrowserRestrictedUrl('https://chrome.google.com/u/1/webstore/devconsole/example'), true);
assert.equal(isBrowserRestrictedUrl('https://chrome.google.com/webstore-malicious'), false);
assert.equal(isCertificateOrTlsError(new TypeError('Failed to fetch')), false);
assert.equal(isCertificateOrTlsError({ cause: { code: 'ERR_CERT_DATE_INVALID' } }), true);
assert.equal(isLoginOrAuthPage('https://accounts.google.com/v3/signin/challenge', '驗證您的身分'), true);

const initialCategories = reconcileCategoryTree(['香氛', '精油', '薰衣草', '未分類']);
const nestedCategories = moveCategory(moveCategory(initialCategories, '精油', '香氛'), '薰衣草', '精油');
assert.deepEqual(categoryPath(nestedCategories, '薰衣草'), ['香氛', '精油', '薰衣草']);
assert.equal(moveCategory(nestedCategories, '香氛', '薰衣草'), nestedCategories);
const promotedCategories = moveCategory(nestedCategories, '精油', null, '香氛', true);
assert.deepEqual(categoryPath(promotedCategories, '薰衣草'), ['精油', '薰衣草']);
assert.deepEqual(categoryFolderSegments('精油', { 精油: ['香氛', '精油'] }), ['香氛', '精油']);

const deleted = [];
const failedReplacement = await replaceBrowserBookmarks({
  create: async ({ url }) => {
    if (url) throw new Error('Simulated bookmark write failure');
    return { id: 'stage' };
  },
  getChildren: async () => [],
  remove: async (id) => deleted.push(id),
  removeTree: async (id) => deleted.push(id),
}, [{ id: '0', children: [{ id: '1', children: [{ id: 'old', url: 'https://example.test/old' }] }] }],
[{ id: 'record', original_url: 'https://example.test/new' }],
{ targetId: '1', title: '整理後書籤', groupBy: 'category' });
assert.equal(failedReplacement.completed, false);
assert.deepEqual(deleted, []);

const bookmark = { chrome_bookmark_id: '42', original_url: 'https://example.test/', category: '工具', tags: ['參考'] };
const importPlan = planBrowserBookmarkImport([
  { ...bookmark, id: 'old', checked_at: '2026-12-01' },
  { ...bookmark, id: 'new', checked_at: '2026-12-02' },
  { ...bookmark, id: 'edited', notes: '保留這筆筆記' },
  { ...bookmark, id: 'html', chrome_bookmark_id: null },
], [bookmark, { ...bookmark, chrome_bookmark_id: '43' }]);
assert.deepEqual([...importPlan.duplicateIds], ['old']);
assert.deepEqual(importPlan.additions.map(({ chrome_bookmark_id }) => chrome_bookmark_id), ['43']);

const browserRecord = { source: 'chrome_bookmarks', original_url: 'https://example.test/' };
const edited = { ...browserRecord, id: 'edited', chrome_bookmark_id: '42', tags: ['參考'], notes: '保留' };
const current = { ...browserRecord, id: 'fresh', chrome_bookmark_id: '43', folder_path: '新位置' };
const report = { id: 'report', original_url: browserRecord.original_url, source: 'html_import' };
const synced = reconcileBrowserBookmarks([
  edited, current, report,
  { source: 'chrome_bookmarks', id: 'removed', chrome_bookmark_id: '44', original_url: 'https://example.test/removed' },
], [current]);
assert.deepEqual(synced, {
  records: [report, { ...edited, chrome_bookmark_id: '43', folder_path: '新位置', bookmark_title: undefined }],
  additions: [],
  removedCount: 2,
});
const second = { ...current, id: 'second', chrome_bookmark_id: '45' };
assert.deepEqual(reconcileBrowserBookmarks(synced.records, [current, second]).records
  .map(({ id }) => id), ['report', 'edited', 'second']);

const placements = planBookmarkPlacements([
  { folder_path: '書籤列 / 04_AI 工具 / 03_圖像' },
  { folder_path: '書籤列 / 02_公司營運' },
  { folder_path: '書籤列' },
  { folder_path: '書籤列 / 04_AI 工具 / 01_聊天' },
  { folder_path: '未分類' },
], 'folder');
assert.deepEqual(placements.map(({ segments }) => segments), [
  [], ['02_公司營運'], ['04_AI 工具', '01_聊天'], ['04_AI 工具', '03_圖像'], ['未分類'],
]);

assert.deepEqual(normalizeTags([' Web,工具，Web ', '工具', '']), ['Web', '工具']);
const fixtures = [
  { id: '1', check_result: 'TIMEOUT' },
  { id: '2', check_result: 'BLOCKED_WAF', folder_path: '書籤列 / 工具', tags: ['網頁'] },
  { id: '3', check_result: 'VALID', folder_path: '書籤列 / 工具', tags: ['網頁'] },
  { id: '4', check_result: 'DEAD_404' },
];
assert.deepEqual(reviewCounts(fixtures), {
  total: 3,
  counts: { unchecked: 0, retry: 1, review: 1, missing: 1 },
});
assert.deepEqual(reviewCounts([{ check_result: 'VALID', category: '工具' }]), {
  total: 0, counts: { unchecked: 0, retry: 0, review: 0, missing: 0 },
});
assert.deepEqual(reviewCounts(fixtures, organizeGroups), {
  total: 2, counts: { uncategorized: 2, untagged: 2 },
});
assert.equal(selectionOutsideResults(new Set(['1', '3']), [fixtures[0]]), 1);
for (const size of [100, 1000, 10000]) {
  const records = Array.from({ length: size }, (_, index) => ({ ...fixtures[index % fixtures.length], id: String(index) }));
  const start = performance.now();
  const selected = new Set(records.map(({ id }) => id));
  assert.equal(selectionOutsideResults(selected, records.slice(0, 25)), size - 25);
  assert.ok(reviewCounts(records).total <= size);
  console.log(`${size} records: selection and task-count logic ${(performance.now() - start).toFixed(1)} ms`);
}
