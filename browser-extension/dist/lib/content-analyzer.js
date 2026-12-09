import {
  CHECK_RESULT,
  MAX_SUMMARY_LENGTH,
  PARKING_HOST_PATTERNS,
  SOFT_404_KEYWORDS,
  SOFT_404_TITLE_PATTERNS,
  WAF_CHALLENGE_PATTERNS,
} from './constants.js';
import { decodeHtmlEntities } from './bookmark-parser.js';

const NOISE_SELECTORS = 'script, style, noscript, nav, footer, aside, svg, iframe, template, form[role="search"]';

function cleanText(text) {
  return (text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function truncateText(text, maxLen = MAX_SUMMARY_LENGTH) {
  if (!text) return '';
  const cleaned = cleanText(text);
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

/**
 * Extract structured fields from HTML using native DOMParser (in Offscreen Document)
 * or a lightweight regex/tag-strip extractor (in Node.js test environments).
 */
export function extractStructuredFields(htmlString, options = {}) {
  if (!htmlString || typeof htmlString !== 'string') {
    return { title: '', description: '', bodyText: '', rawTextLength: 0 };
  }

  if (typeof DOMParser !== 'undefined' && !options.forceStringExtractor) {
    return extractWithDOM(htmlString, new DOMParser());
  }
  return extractWithStringFallback(htmlString);
}

/**
 * Strip scripts, styles, iframes, and inline event handler attributes (onclick, onload, onerror...)
 * BEFORE calling DOMParser.parseFromString() so Chromium MV3 CSP never logs inline-handler violations.
 */
export function sanitizeHtmlForDomParser(htmlString) {
  return String(htmlString || '')
    .replace(/<(script|style|noscript|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

export function extractWithDOM(htmlString, domParser) {
  const safeHtml = sanitizeHtmlForDomParser(htmlString);
  const doc = domParser.parseFromString(safeHtml, 'text/html');

  const title = cleanText(
    doc.querySelector('title')?.textContent ||
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
    ''
  );

  const metaDesc = cleanText(
    doc.querySelector('meta[name="description" i]')?.getAttribute('content') ||
    doc.querySelector('meta[property="og:description" i]')?.getAttribute('content') ||
    doc.querySelector('meta[name="twitter:description" i]')?.getAttribute('content') ||
    ''
  );

  // Clone body to strip noise nodes without mutating original if needed
  const body = doc.body;
  if (!body) {
    return { title, description: metaDesc, bodyText: '', rawTextLength: 0 };
  }

  const noiseNodes = body.querySelectorAll(NOISE_SELECTORS);
  for (const el of noiseNodes) {
    el.remove();
  }

  const parts = [];
  const seen = new Set();

  const pushUnique = (txt) => {
    const c = cleanText(txt);
    if (!c || c.length < 2) return;
    if (seen.has(c)) return;
    seen.add(c);
    parts.push(c);
  };

  // Priority 1: <main> or <article>
  const primaryContainers = body.querySelectorAll('main, article, [role="main"]');
  const searchScope = primaryContainers.length > 0 ? primaryContainers : [body];

  for (const container of searchScope) {
    const semanticEls = container.querySelectorAll('h1, h2, h3, p');
    for (const el of semanticEls) {
      pushUnique(el.textContent);
      if (parts.join(' ').length >= 800) break;
    }
    if (parts.join(' ').length >= 800) break;
  }

  // Fallback to container textContent if semantic tags were sparse (e.g. div-heavy pages)
  let bodyText = cleanText(parts.join(' '));
  if (bodyText.length < 120) {
    const fallbackText = cleanText(
      primaryContainers.length > 0
        ? Array.from(primaryContainers).map((el) => el.textContent).join(' ')
        : body.textContent
    );
    if (fallbackText.length > bodyText.length) {
      bodyText = fallbackText;
    }
  }

  const rawTextLength = cleanText(body.textContent).length;

  return {
    title,
    description: metaDesc,
    bodyText,
    rawTextLength,
  };
}

export function extractWithStringFallback(htmlString) {
  const titleMatch = htmlString.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = cleanText(decodeHtmlEntities(titleMatch ? titleMatch[1] : ''));

  const getMetaContent = (html, attrPattern) => {
    const re = new RegExp(`<meta\\b[^>]*${attrPattern}[^>]*>`, 'i');
    const tagMatch = html.match(re);
    if (!tagMatch) return '';
    const contentMatch = tagMatch[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    return cleanText(decodeHtmlEntities(contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? '') : ''));
  };

  const description =
    getMetaContent(htmlString, 'name\\s*=\\s*["\']description["\']') ||
    getMetaContent(htmlString, 'property\\s*=\\s*["\']og:description["\']') ||
    getMetaContent(htmlString, 'name\\s*=\\s*["\']twitter:description["\']');

  // Remove head & noise blocks
  let cleanedHtml = htmlString
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|nav|footer|aside|svg|iframe|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Prefer <main> or <article>
  const mainMatches = [...cleanedHtml.matchAll(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  const scopeHtml = mainMatches.length > 0 ? mainMatches.join(' ') : cleanedHtml;

  const semanticParts = [];
  const seen = new Set();
  for (const m of scopeHtml.matchAll(/<(h1|h2|h3|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const txt = cleanText(decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')));
    if (txt.length >= 2 && !seen.has(txt)) {
      seen.add(txt);
      semanticParts.push(txt);
    }
  }

  let bodyText = cleanText(semanticParts.join(' '));
  const plainFallback = cleanText(decodeHtmlEntities(scopeHtml.replace(/<[^>]+>/g, ' ')));
  if (bodyText.length < 120 && plainFallback.length > bodyText.length) {
    bodyText = plainFallback;
  }

  const rawTextLength = cleanText(decodeHtmlEntities(cleanedHtml.replace(/<[^>]+>/g, ' '))).length;

  return {
    title,
    description,
    bodyText,
    rawTextLength,
  };
}

/**
 * Assemble weighted 300-character essence summary:
 * 1. <title> (highest weight)
 * 2. <meta name="description"> / og:description
 * 3. Clean main/article/h1-h3/p body text to fill up to 300 chars
 */
export function buildWeightedSummary({ title, description, bodyText }, maxLen = MAX_SUMMARY_LENGTH) {
  const segments = [];
  const t = cleanText(title);
  const d = cleanText(description);
  const b = cleanText(bodyText);

  if (t) {
    segments.push(t);
  }

  if (d && (!t || !t.toLowerCase().includes(d.toLowerCase()))) {
    segments.push(d);
  }

  let current = segments.join(' | ');
  if (current.length >= maxLen) {
    return truncateText(current, maxLen);
  }

  if (b) {
    // Avoid duplicating title or description at the start of bodyText
    let remainingBody = b;
    if (t && remainingBody.startsWith(t)) {
      remainingBody = cleanText(remainingBody.slice(t.length));
    }
    if (d && remainingBody.startsWith(d)) {
      remainingBody = cleanText(remainingBody.slice(d.length));
    }

    if (remainingBody) {
      current = current ? `${current} | ${remainingBody}` : remainingBody;
    }
  }

  return truncateText(current, maxLen);
}

/**
 * Tokenize string for cross-lingual (CJK + Latin) similarity comparison.
 * - Latin/digits: lowercase words >= 2 chars
 * - CJK characters: bigrams (or single char if only 1 CJK char)
 */
export function extractSemanticTokens(text) {
  const normalized = cleanText(text).toLowerCase();
  if (!normalized) return new Set();

  const tokens = new Set();

  // Latin & numeric words
  const latinMatches = normalized.match(/[a-z0-9]{2,}/g) || [];
  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'com', 'www', 'org', 'net', 'http', 'https', 'html', 'index', 'home', 'page', 'official', 'site']);
  for (const w of latinMatches) {
    if (!stopWords.has(w)) tokens.add(w);
  }

  // CJK sequences -> bigrams
  const cjkRuns = normalized.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

export function computeTokenOverlap(strA, strB) {
  const tokensA = extractSemanticTokens(strA);
  const tokensB = extractSemanticTokens(strB);
  if (tokensA.size === 0 || tokensB.size === 0) return null;

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap++;
  }
  const minSize = Math.min(tokensA.size, tokensB.size);
  return minSize > 0 ? overlap / minSize : 0;
}

function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

const MULTI_PART_TLDS = new Set([
  'com.tw', 'org.tw', 'net.tw', 'idv.tw', 'gov.tw', 'edu.tw', 'mil.tw',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'ac.jp',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'org.hk', 'edu.hk', 'gov.hk',
  'com.au', 'net.au', 'org.au', 'co.kr', 'com.sg', 'com.my', 'co.nz', 'com.br',
]);

/**
 * Extract registrable root domain (eTLD+1), e.g.:
 *   notebook.google.com -> google.com
 *   accounts.google.com -> google.com
 *   www.ailan.idv.tw    -> ailan.idv.tw
 */
export function getRegistrableDomain(hostname) {
  const host = String(hostname || '').replace(/^www\./i, '').toLowerCase();
  if (!host) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === 'localhost') return host;
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function isLoginOrAuthPage(finalUrl, title = '') {
  try {
    const parsed = new URL(finalUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (/^(accounts|login|signin|auth|authenticator|sso|id|oauth|passport|member)\./i.test(host)) {
      return true;
    }
    if (/\/(login|loginpage|signin|sign-in|servicelogin|oauth|oauth2|auth|sso|visitor\/visitor|account\/login)\b/i.test(path)) {
      return true;
    }
  } catch {
    // ignore invalid URL
  }
  if (/\b(sign\s*in|log\s*in|google\s*accounts?|sina\s*visitor\s*system)\b|登入|登錄|登录|帳號驗證|驗證您的身分|验证您的身份/i.test(title || '')) {
    return true;
  }
  return false;
}

const BRAND_FAMILY_GROUPS = [
  ['google.com', 'google.com.tw', 'withgoogle.com', 'grow.google', 'youtube.com', 'youtu.be'],
  ['facebook.com', 'fb.com', 'meta.com', 'instagram.com'],
  ['openai.com', 'chatgpt.com'],
  ['notion.so', 'notion.com'],
  ['cursor.com', 'cursor.sh'],
  ['weibo.com', 'sina.com.cn'],
];

function isSameBrandFamily(rootA, rootB) {
  if (!rootA || !rootB) return false;
  if (rootA === rootB) return true;
  const labelA = rootA.split('.')[0];
  const labelB = rootB.split('.')[0];
  if (labelA && labelA.length >= 3 && labelA === labelB) return true;
  return BRAND_FAMILY_GROUPS.some((group) => group.includes(rootA) && group.includes(rootB));
}

function isParkingHost(url) {
  const host = getHostname(url);
  if (!host) return false;
  return PARKING_HOST_PATTERNS.some((re) => re.test(host));
}

const GAMBLING_TAKEOVER_RE = /娛樂城|娱乐城|線上博弈|百家樂|slot\s*bonus|online\s*casino/i;

function isSpaShellHtml(html, rawTextLength) {
  if (!html || rawTextLength >= 100) return false;
  const scriptCount = (html.match(/<script\b/gi) || []).length;
  if (scriptCount >= 2 && rawTextLength < 60) return true;
  if (/id\s*=\s*["'](root|app|__next|__nuxt|svelte)["']|ng-version|enable\s+javascript|請開啟\s*javascript|redirecting\.{0,3}/i.test(html)) {
    return true;
  }
  return false;
}

/**
 * Next.js can return its React Server Components (Flight) transport instead of
 * an HTML document.  The payload contains strings such as `4:I[...]`,
 * `$undefined`, and serialized `children` trees.  Treating it as page text
 * creates a useless summary full of framework internals.
 */
function isFrameworkTransportPayload(html) {
  const sample = String(html || '').trimStart().slice(0, 12000);
  if (!sample) return false;

  const looksLikeHtml = /^(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(sample);
  if (looksLikeHtml) return false;

  const nextFlightSignals = [
    /(?:^|\n)\s*[0-9a-f]+:[A-Z]\[/i,
    /\[\"\$\",\"\$[A-Za-z0-9_]+\"/,
    /\$undefined/,
    /\"children\"\s*:/,
    /__PAGE__/,
  ];
  return nextFlightSignals.filter((pattern) => pattern.test(sample)).length >= 2;
}

/**
 * Detect whether HTTP 200 HTML is actually a Parked domain, WAF challenge, Soft 404,
 * Domain Changed, or genuinely VALID.
 */
export function analyzePageContent({
  html,
  bookmarkTitle = '',
  originalUrl = '',
  finalUrl = '',
  forceStringExtractor = false,
}) {
  const effectiveFinalUrl = finalUrl || originalUrl;

  // A framework transport stream is not user-facing page content. Mark it as
  // requiring the existing rendered-tab fallback; Wayback callers will simply
  // keep the snapshot URL without persisting transport syntax as a summary.
  if (isFrameworkTransportPayload(html)) {
    return {
      check_result: CHECK_RESULT.BLOCKED_WAF,
      is_valid: 'unknown',
      extracted_summary: '',
      detected_title: '',
      reason: 'framework_transport_payload',
    };
  }

  const fields = extractStructuredFields(html, { forceStringExtractor });
  const summary = buildWeightedSummary(fields, MAX_SUMMARY_LENGTH);
  const combinedLower = `${fields.title} ${fields.description} ${fields.bodyText.slice(0, 1200)}`.toLowerCase();

  // 0. Known Domain Parking / Aftermarket Hostnames (check BEFORE WAF because hugedomains.com uses Cloudflare!)
  if (isParkingHost(effectiveFinalUrl)) {
    return {
      check_result: CHECK_RESULT.SOFT_404_PARKED,
      is_valid: false,
      extracted_summary: summary,
      detected_title: fields.title,
      reason: 'parking_hostname',
    };
  }

  // 1. WAF challenge page masquerading as 200 (including Chinese "請稍候..." / "瀏覽器安全檢查中...")
  if (WAF_CHALLENGE_PATTERNS.some((re) => re.test(fields.title) || re.test(combinedLower.slice(0, 800)))) {
    if (fields.rawTextLength < 1200) {
      return {
        check_result: CHECK_RESULT.BLOCKED_WAF,
        is_valid: 'unknown',
        extracted_summary: '',
        detected_title: fields.title,
        reason: 'waf_challenge_page',
      };
    }
  }

  // 2. Soft 404 / Domain Parking detection
  const matchedTitlePattern = SOFT_404_TITLE_PATTERNS.some((re) => re.test(fields.title));
  const matchedKeyword = SOFT_404_KEYWORDS.find((kw) => combinedLower.includes(kw));

  if (matchedTitlePattern) {
    return {
      check_result: CHECK_RESULT.SOFT_404_PARKED,
      is_valid: false,
      extracted_summary: summary,
      detected_title: fields.title,
      reason: 'soft_404_title',
    };
  }

  if (matchedKeyword && fields.rawTextLength < 1500) {
    return {
      check_result: CHECK_RESULT.SOFT_404_PARKED,
      is_valid: false,
      extracted_summary: summary,
      detected_title: fields.title,
      reason: `parking_keyword:${matchedKeyword}`,
    };
  }

  // 3. Domain Changed detection:
  // - Cross-domain redirect to an unrelated domain (e.g., wretch.cc -> tw.yahoo.com, twbbs.net.tw -> casinobonus.tw)
  // - Same-domain gambling takeover or bare unrelated domain stub (e.g., "mk-h.de")
  // Guards against false positives on same-domain Chinese/English titles, login/SSO pages, brand families, and SPAs.
  const origHost = getHostname(originalUrl);
  const finalHost = getHostname(effectiveFinalUrl);
  const origRoot = getRegistrableDomain(origHost);
  const finalRoot = getRegistrableDomain(finalHost);
  const sameBrand = isSameBrandFamily(origRoot, finalRoot);
  const rootDomainChanged = Boolean(origRoot && finalRoot && !sameBrand);

  const authPage = isLoginOrAuthPage(effectiveFinalUrl, fields.title);
  const spaShell = isSpaShellHtml(html, fields.rawTextLength);

  if (!authPage && bookmarkTitle && fields.title) {
    const origBrand = origRoot ? origRoot.split('.')[0] : '';
    const finalBrand = finalRoot ? finalRoot.split('.')[0] : '';

    if (rootDomainChanged) {
      const overlap = computeTokenOverlap(
        `${bookmarkTitle} ${origBrand}`,
        `${fields.title} ${fields.description} ${finalBrand}`
      );
      if (overlap !== null && overlap === 0 && fields.bodyText.length < 300) {
        return {
          check_result: CHECK_RESULT.DOMAIN_CHANGED,
          is_valid: false,
          extracted_summary: summary,
          detected_title: fields.title,
          reason: 'cross_domain_title_mismatch',
        };
      }
    } else if (!spaShell) {
      // Same-domain takeover checks:
      // (a) Gambling takeover on a non-gambling bookmark (e.g., "東方命理 - 娛樂城")
      if (GAMBLING_TAKEOVER_RE.test(fields.title) && !GAMBLING_TAKEOVER_RE.test(bookmarkTitle)) {
        return {
          check_result: CHECK_RESULT.DOMAIN_CHANGED,
          is_valid: false,
          extracted_summary: summary,
          detected_title: fields.title,
          reason: 'same_domain_gambling_takeover',
        };
      }
      // (b) Bare unrelated domain name stub (e.g., page title is just "mk-h.de" with empty body)
      const trimmedTitle = fields.title.trim().toLowerCase();
      if (
        /^[a-z0-9-]+\.[a-z]{2,}$/.test(trimmedTitle) &&
        trimmedTitle !== origRoot &&
        trimmedTitle !== origHost &&
        fields.bodyText.length < 40
      ) {
        return {
          check_result: CHECK_RESULT.DOMAIN_CHANGED,
          is_valid: false,
          extracted_summary: summary,
          detected_title: fields.title,
          reason: 'same_domain_unrelated_domain_stub',
        };
      }
    }
  }

  return {
    check_result: CHECK_RESULT.VALID,
    is_valid: true,
    extracted_summary: summary,
    detected_title: fields.title,
    reason: 'ok',
  };
}
