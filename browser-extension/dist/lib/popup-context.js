export function popupBookmarkUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

export function popupUrlKey(value) {
  const href = popupBookmarkUrl(value);
  if (!href) return '';
  const url = new URL(href);
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.href;
}

export function findPopupBookmarks(tree, url) {
  const key = popupUrlKey(url);
  if (!key) return [];
  const matches = [];
  function visit(nodes) {
    for (const node of nodes) {
      if (node.url && popupUrlKey(node.url) === key) matches.push(node);
      if (node.children) visit(node.children);
    }
  }
  visit(tree);
  return matches.sort((a, b) => Number(b.url === url) - Number(a.url === url));
}
