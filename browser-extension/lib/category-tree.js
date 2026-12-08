export function reconcileCategoryTree(names, saved = []) {
  const available = new Set(names.filter((name) => name && name !== '未分類'));
  const seen = new Set();
  const rows = [];
  for (const item of saved) {
    if (!available.has(item.name) || seen.has(item.name)) continue;
    seen.add(item.name);
    rows.push({ name: item.name, parent: available.has(item.parent) ? item.parent : null });
  }
  for (const name of available) if (!seen.has(name)) rows.push({ name, parent: null });
  const byName = new Map(rows.map((row) => [row.name, row]));
  for (const row of rows) {
    const visited = new Set([row.name]);
    let parent = row.parent;
    while (parent !== null) {
      if (visited.has(parent)) {
        row.parent = null;
        break;
      }
      visited.add(parent);
      parent = byName.get(parent)?.parent ?? null;
    }
  }
  return rows;
}

export function categoryPath(rows, name) {
  const parents = new Map(rows.map((row) => [row.name, row.parent]));
  const path = [];
  const seen = new Set();
  for (let current = name; current && !seen.has(current); current = parents.get(current)) {
    seen.add(current);
    path.unshift(current);
  }
  return path;
}

export function moveCategory(rows, name, parent = null, anchor = null, after = false) {
  if (!rows.some((row) => row.name === name) ||
      (parent && (!rows.some((row) => row.name === parent) || categoryPath(rows, parent).includes(name)))) return rows;
  const next = rows.filter((row) => row.name !== name);
  const index = anchor ? next.findIndex((row) => row.name === anchor && row.parent === parent) : -1;
  if (anchor && index < 0) return rows;
  next.splice(index < 0 ? next.length : index + Number(after), 0, { name, parent });
  return next;
}

export function categoryFolderSegments(name, paths) {
  const fallback = name || '未分類';
  const path = paths && Object.hasOwn(paths, fallback) ? paths[fallback] : null;
  if (!Array.isArray(path) || !path.length || path.at(-1) !== fallback ||
      !path.every((part) => typeof part === 'string' && part.trim())) return [fallback];
  return path;
}
