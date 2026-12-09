export const reviewGroups = {
  unchecked: { label: '未檢測', match: (record) => record.check_result === 'UNCHECKED' },
  retry: { label: '建議重新檢測', match: (record) => ['TIMEOUT', 'DEAD_UNREACHABLE'].includes(record.check_result) },
  review: { label: '需要人工確認', match: (record) => ['BLOCKED_WAF', 'SSL_ERROR', 'DOMAIN_CHANGED', 'SOFT_404_PARKED'].includes(record.check_result) },
  missing: { label: '可能已失效', match: (record) => record.check_result === 'DEAD_404' },
};

export const organizeGroups = {
  uncategorized: { label: '未放入分類資料夾', match: (record) => !record.folder_path || record.folder_path === '未分類' },
  untagged: { label: '未加標籤', match: (record) => !record.tags?.length },
};

export function reviewCounts(records, groups = reviewGroups) {
  const entries = Object.entries(groups);
  const counts = Object.fromEntries(entries.map(([key]) => [key, 0]));
  let total = 0;
  for (const record of records) {
    if (groups === reviewGroups && record.skip_scan) continue;
    let matched = false;
    for (const [key, group] of entries) {
      if (!group.match(record)) continue;
      counts[key]++;
      matched = true;
    }
    if (matched) total++;
  }
  return { total, counts };
}

export function selectionOutsideResults(selected, results) {
  const visible = new Set(results.map(({ id }) => id));
  return [...selected].filter((id) => !visible.has(id)).length;
}

export function normalizeTags(tags) {
  return [...new Set(tags.flatMap((tag) => String(tag).split(/[,，]/)).map((tag) => tag.trim()).filter(Boolean))];
}
