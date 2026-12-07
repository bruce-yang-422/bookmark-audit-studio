/**
 * Bookmark parser supporting:
 * 1. Netscape Bookmark HTML files (`bookmarks*.html`) via native DOMParser (browser/offscreen)
 *    or deterministic HTML tokenizer fallback (Node.js / non-DOM environments).
 * 2. Chrome Bookmarks API tree (`chrome.bookmarks.getTree()`).
 */

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#x27': "'",
};

export function decodeHtmlEntities(str) {
  if (!str) return '';
  return str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, lower)) {
      return HTML_ENTITY_MAP[lower];
    }
    if (lower.startsWith('#x')) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith('#')) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return match;
  });
}

function normalizeWhitespace(str) {
  return (str || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function isSupportedHttpUrl(url) {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Parse Netscape bookmark HTML using browser DOMParser when available.
 */
export function parseBookmarksHtmlWithDOM(htmlText, domParserInstance) {
  const safeHtml = String(htmlText || '').replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const doc = domParserInstance.parseFromString(safeHtml, 'text/html');
  const items = [];
  const folders = new Set();

  function walkContainer(container, pathStack) {
    let pendingFolder = null;

    for (const node of container.children) {
      const tag = node.tagName.toUpperCase();

      if (tag === 'DT') {
        // Check if DT contains an H3 (folder header) or an A (bookmark)
        let directH3 = null;
        let directA = null;
        let nestedDL = null;
        const extraChildren = [];

        for (const child of node.children) {
          const cTag = child.tagName.toUpperCase();
          if (cTag === 'H3' && !directH3) {
            directH3 = child;
          } else if (cTag === 'A' && !directA) {
            directA = child;
          } else if (cTag === 'DL' && !nestedDL) {
            nestedDL = child;
          } else if (cTag === 'DT' || cTag === 'P' || cTag === 'DL') {
            extraChildren.push(child);
          }
        }

        if (directH3) {
          const folderName = normalizeWhitespace(directH3.textContent) || '未命名資料夾';
          const nextPath = [...pathStack, folderName];
          folders.add(nextPath.join(' / '));
          if (nestedDL) {
            walkContainer(nestedDL, nextPath);
            pendingFolder = null;
          } else {
            pendingFolder = folderName;
          }
        } else if (directA) {
          pendingFolder = null;
          const href = (directA.getAttribute('href') || '').trim();
          const title = normalizeWhitespace(directA.textContent) || href;
          const addDate = directA.getAttribute('add_date') || null;
          const folderPath = pathStack.length > 0 ? pathStack.join(' / ') : '未分類';
          if (isSupportedHttpUrl(href)) {
            items.push({
              id: `bm_${items.length + 1}`,
              source: 'html_import',
              chrome_bookmark_id: null,
              original_url: href,
              bookmark_title: title,
              folder_path: folderPath,
              add_date: addDate,
            });
          }
        }

        // Some HTML5 parsers nest subsequent elements inside DT/P
        for (const extra of extraChildren) {
          const eTag = extra.tagName.toUpperCase();
          if (eTag === 'DL') {
            const nextPath = pendingFolder ? [...pathStack, pendingFolder] : pathStack;
            pendingFolder = null;
            walkContainer(extra, nextPath);
          } else if (eTag === 'P') {
            walkContainer(extra, pathStack);
          } else if (eTag === 'DT') {
            // Wrap single DT walk
            const fakeParent = { children: [extra] };
            walkContainer(fakeParent, pathStack);
          }
        }
      } else if (tag === 'DL') {
        const nextPath = pendingFolder ? [...pathStack, pendingFolder] : pathStack;
        pendingFolder = null;
        walkContainer(node, nextPath);
      } else if (tag === 'P') {
        walkContainer(node, pathStack);
      }
    }
  }

  const rootDL = doc.querySelector('dl');
  if (rootDL) {
    walkContainer(rootDL, []);
  }

  return {
    items,
    folderCount: folders.size,
  };
}

/**
 * Deterministic Netscape bookmark HTML parser (no DOM dependency).
 * Works identically in Service Worker, Node.js tests, and browsers.
 */
export function parseBookmarksHtmlString(htmlText) {
  const items = [];
  const folders = new Set();
  const stack = [];
  let pendingFolder = null;
  let rootDlEntered = false;

  // Match opening <DL>, closing </DL>, <H3 ...>...</H3>, and <A ...>...</A> in document order
  const tokenRegex = /<DL\b[^>]*>|<\/DL>|<H3\b[^>]*>([\s\S]*?)<\/H3>|<A\b([^>]*)>([\s\S]*?)<\/A>/gi;
  let match;

  while ((match = tokenRegex.exec(htmlText)) !== null) {
    const full = match[0];
    const upperStart = full.slice(0, 4).toUpperCase();

    if (upperStart.startsWith('<DL')) {
      if (!rootDlEntered) {
        rootDlEntered = true;
      } else {
        stack.push(pendingFolder || '未命名資料夾');
        folders.add(stack.join(' / '));
        pendingFolder = null;
      }
    } else if (upperStart.startsWith('</DL')) {
      if (stack.length > 0) {
        stack.pop();
      }
      pendingFolder = null;
    } else if (upperStart.startsWith('<H3')) {
      const rawName = match[1].replace(/<[^>]*>/g, '');
      pendingFolder = normalizeWhitespace(decodeHtmlEntities(rawName)) || '未命名資料夾';
    } else if (upperStart.startsWith('<A')) {
      const attrs = match[2] || '';
      const hrefMatch = attrs.match(/\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const addDateMatch = attrs.match(/\bADD_DATE\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : '';
      const href = decodeHtmlEntities(rawHref).trim();
      const rawTitle = (match[3] || '').replace(/<[^>]*>/g, '');
      const title = normalizeWhitespace(decodeHtmlEntities(rawTitle)) || href;
      const addDate = addDateMatch ? (addDateMatch[1] ?? addDateMatch[2] ?? addDateMatch[3] ?? null) : null;

      if (isSupportedHttpUrl(href)) {
        const folderPath = stack.length > 0 ? stack.join(' / ') : '未分類';
        items.push({
          id: `bm_${items.length + 1}`,
          source: 'html_import',
          chrome_bookmark_id: null,
          original_url: href,
          bookmark_title: title,
          folder_path: folderPath,
          add_date: addDate,
        });
      }
    }
  }

  return {
    items,
    folderCount: folders.size,
  };
}

/**
 * Unified HTML parser entry point: uses DOMParser when available (with fallback check),
 * otherwise uses deterministic string parser.
 */
export function parseBookmarksHtml(htmlText, options = {}) {
  if (!htmlText || typeof htmlText !== 'string') {
    return { items: [], folderCount: 0, skippedCount: 0, duplicateCount: 0 };
  }

  let parsed;
  if (typeof DOMParser !== 'undefined' && !options.forceStringParser) {
    parsed = parseBookmarksHtmlWithDOM(htmlText, new DOMParser());
  } else {
    parsed = parseBookmarksHtmlString(htmlText);
  }

  // Count total <A> links in source to compute skipped non-http(s) count
  const totalAnchors = (htmlText.match(/<A\b[^>]*HREF=/gi) || []).length;
  const skippedCount = Math.max(0, totalAnchors - parsed.items.length);

  let finalItems = parsed.items;
  let duplicateCount = 0;

  if (options.deduplicateUrls) {
    const seen = new Set();
    finalItems = [];
    for (const item of parsed.items) {
      if (seen.has(item.original_url)) {
        duplicateCount++;
        continue;
      }
      seen.add(item.original_url);
      finalItems.push(item);
    }
  }

  // Re-index cleanly
  finalItems = finalItems.map((item, idx) => ({
    ...item,
    id: `bm_${idx + 1}`,
  }));

  return {
    items: finalItems,
    folderCount: parsed.folderCount,
    skippedCount,
    duplicateCount,
  };
}

/**
 * Flatten chrome.bookmarks.getTree() nodes into the same bookmark item format.
 */
export function parseChromeBookmarkTree(treeNodes, options = {}) {
  const items = [];
  const folders = new Set();
  let skippedCount = 0;

  function walk(nodes, pathStack) {
    for (const node of nodes || []) {
      if (node.url) {
        if (isSupportedHttpUrl(node.url)) {
          items.push({
            id: `bm_${items.length + 1}`,
            source: 'chrome_bookmarks',
            chrome_bookmark_id: node.id || null,
            original_url: node.url.trim(),
            bookmark_title: normalizeWhitespace(node.title) || node.url.trim(),
            folder_path: pathStack.length > 0 ? pathStack.join(' / ') : '未分類',
            add_date: node.dateAdded ? String(Math.floor(node.dateAdded / 1000)) : null,
          });
        } else {
          skippedCount++;
        }
      } else if (Array.isArray(node.children)) {
        const title = normalizeWhitespace(node.title);
        // Root node (id === '0') typically has empty title
        const nextPath = title ? [...pathStack, title] : pathStack;
        if (nextPath.length > 0) {
          folders.add(nextPath.join(' / '));
        }
        walk(node.children, nextPath);
      }
    }
  }

  walk(treeNodes, []);

  let finalItems = items;
  let duplicateCount = 0;
  if (options.deduplicateUrls) {
    const seen = new Set();
    finalItems = [];
    for (const item of items) {
      if (seen.has(item.original_url)) {
        duplicateCount++;
        continue;
      }
      seen.add(item.original_url);
      finalItems.push(item);
    }
  }

  finalItems = finalItems.map((item, idx) => ({
    ...item,
    id: `bm_${idx + 1}`,
  }));

  return {
    items: finalItems,
    folderCount: folders.size,
    skippedCount,
    duplicateCount,
  };
}
