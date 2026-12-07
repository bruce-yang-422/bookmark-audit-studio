import { MSG_TYPE } from '../lib/constants.js';
import { parseBookmarksHtml } from '../lib/bookmark-parser.js';
import { analyzePageContent } from '../lib/content-analyzer.js';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') {
    return false;
  }

  try {
    if (message.type === MSG_TYPE.OFFSCREEN_PARSE_BOOKMARKS) {
      const result = parseBookmarksHtml(message.payload.html, {
        deduplicateUrls: Boolean(message.payload.deduplicateUrls),
      });
      sendResponse({ ok: true, data: result });
      return false;
    }

    if (message.type === MSG_TYPE.OFFSCREEN_ANALYZE_HTML) {
      const result = analyzePageContent({
        html: message.payload.html,
        bookmarkTitle: message.payload.bookmarkTitle,
        originalUrl: message.payload.originalUrl,
        finalUrl: message.payload.finalUrl,
      });
      sendResponse({ ok: true, data: result });
      return false;
    }

    sendResponse({ ok: false, error: `Unknown offscreen message type: ${message.type}` });
  } catch (err) {
    sendResponse({ ok: false, error: err?.message || String(err) });
  }

  return false;
});
