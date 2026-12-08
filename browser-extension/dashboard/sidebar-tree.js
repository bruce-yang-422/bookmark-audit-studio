export function buildSidebarTree(folders, records) {
  const roots = [];
  const paths = new Map();
  const nodesById = new Map();

  function add(path, name, parent = null) {
    if (paths.has(path)) return paths.get(path);
    const node = { path, name, children: [], count: 0 };
    (parent?.children || roots).push(node);
    paths.set(path, node);
    return node;
  }

  for (const folder of folders) {
    const parent = nodesById.get(folder.parentId);
    nodesById.set(folder.id, add(folder.path, folder.title, parent));
  }
  for (const record of records) {
    const path = record.folder_path || '未分類';
    if (paths.has(path)) {
      paths.get(path).count++;
      continue;
    }
    let parent = null;
    let key = '';
    for (const segment of path.split(' / ')) {
      key = key ? key + ' / ' + segment : segment;
      parent = add(key, segment, parent);
    }
    parent.count++;
  }
  return roots;
}
