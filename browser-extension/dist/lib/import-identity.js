const BOOKMARK_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function createBookmarkId(isTaken, random = globalThis.crypto) {
  const bytes = new Uint8Array(6);
  for (;;) {
    random.getRandomValues(bytes);
    const id = 'BKM' + Array.from(bytes, (byte) => BOOKMARK_ID_ALPHABET[byte % BOOKMARK_ID_ALPHABET.length]).join('');
    if (!isTaken(id)) return id;
  }
}

export function createBookmarkExportIdAllocator(records) {
  const existingIds = new Set(records.map(({ id }) => id).filter(Boolean));
  const usedIds = new Set();
  return (preferredId) => {
    const id = preferredId && !usedIds.has(preferredId)
      ? preferredId
      : createBookmarkId((candidate) => existingIds.has(candidate) || usedIds.has(candidate));
    usedIds.add(id);
    return id;
  };
}

export function normalizeRecordUid(value) {
  return typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value.trim())
    ? value.trim().toLowerCase()
    : '';
}

function indexRows(rows, keyFor) {
  const index = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!key) continue;
    const matches = index.get(key);
    if (matches) matches.push(row);
    else index.set(key, [row]);
  }
  return index;
}

export function planReportMerge(existing, incoming) {
  const existingByUid = indexRows(existing, (row) => normalizeRecordUid(row.record_uid));
  const importedByUid = indexRows(incoming, (row) => normalizeRecordUid(row.record_uid));
  const proposed = incoming.map((row) => {
    const uid = normalizeRecordUid(row.record_uid);
    if (!uid) return { row, conflict: '缺少有效的 record_uid，請使用新版匯出檔，或改用附加匯入' };
    if (importedByUid.get(uid).length > 1) return { row, conflict: '檔案內有重複的書籤識別碼' };

    const matches = existingByUid.get(uid) || [];
    if (matches.length > 1) return { row, conflict: '有多筆相符的工作台書籤' };
    const [match] = matches;
    if (match && match.original_url !== row.original_url) return { row, conflict: '識別碼相同，但原始網址不同' };
    return { row, match };
  });

  const proposedByTarget = indexRows(proposed, (item) => item.match?.id);
  return proposed.map((item) => item.match && proposedByTarget.get(item.match.id).length > 1
    ? { row: item.row, conflict: '多列同時對應同一筆工作台書籤' }
    : item);
}
