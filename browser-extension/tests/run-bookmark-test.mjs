/**
 * CLI tool to inspect & test parsing/exporting on `bookmarks_2026_12_8.html`
 * Usage:
 *   node tests/run-bookmark-test.mjs                         # Parse & inspect all 688 bookmarks
 *   node tests/run-bookmark-test.mjs --live --limit 10       # Live HTTP check first 10 bookmarks & export JSON/MD
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHECK_RESULT, MAX_HTML_BYTES } from '../lib/constants.js';
import { parseBookmarksHtml } from '../lib/bookmark-parser.js';
import { analyzePageContent } from '../lib/content-analyzer.js';
import { computeSummary, exportToJsonString, exportToMarkdownString } from '../lib/exporter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultInput = path.resolve(__dirname, '..', '..', 'bookmarks_2026_12_8.html');

const args = process.argv.slice(2);
const liveMode = args.includes('--live');
const limitIdx = args.indexOf('--limit');
const limit = limitIdx !== -1 ? Math.max(1, Number(args[limitIdx + 1]) || 10) : 10;
const inputIdx = args.indexOf('--input');
const inputPath = inputIdx !== -1 ? path.resolve(args[inputIdx + 1]) : defaultInput;

const html = fs.readFileSync(inputPath, 'utf8');
const parsed = parseBookmarksHtml(html, { deduplicateUrls: false });
const deduped = parseBookmarksHtml(html, { deduplicateUrls: true });

console.log('=== Bookmark Parser Report ===');
console.log(`Input File     : ${inputPath}`);
console.log(`Total Links    : ${parsed.items.length}`);
console.log(`Unique Links   : ${deduped.items.length} (Duplicates: ${deduped.duplicateCount})`);
console.log(`Folders Count  : ${parsed.folderCount}`);
console.log(`Skipped NonHTTP: ${parsed.skippedCount}`);

// Folder distribution top 15
const folderStats = new Map();
for (const item of parsed.items) {
  folderStats.set(item.folder_path, (folderStats.get(item.folder_path) || 0) + 1);
}
console.log('\nTop 15 Folders:');
for (const [folder, count] of [...folderStats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
  console.log(`  [${String(count).padStart(3, ' ')}] ${folder}`);
}

if (!liveMode) {
  console.log('\nSample Parsed Entries (first 5):');
  for (const item of parsed.items.slice(0, 5)) {
    console.log(`  - [${item.folder_path}] ${item.bookmark_title} -> ${item.original_url}`);
  }
  console.log('\nTip: Run with `--live --limit 10` (with network access) to perform live HTTP checks and generate sample JSON/MD reports.');
  process.exit(0);
}

// Live HTTP check mode (for external testing outside offline sandbox)
async function checkUrl(item, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  try {
    const resp = await fetch(item.original_url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 BookmarkAuditStudio/1.0' },
    });
    const finalUrl = resp.url || item.original_url;
    if (resp.status === 404 || resp.status === 410) {
      return { ...item, final_url: finalUrl, http_status: resp.status, check_result: CHECK_RESULT.DEAD_404, is_valid: false, extracted_summary: '', wayback_fallback_url: null, checked_at: nowIso() };
    }
    if ([403, 429, 503, 401, 451].includes(resp.status)) {
      return { ...item, final_url: finalUrl, http_status: resp.status, check_result: CHECK_RESULT.BLOCKED_WAF, is_valid: 'unknown', extracted_summary: '', wayback_fallback_url: null, checked_at: nowIso() };
    }
    if (resp.status >= 200 && resp.status < 300) {
      const text = (await resp.text()).slice(0, MAX_HTML_BYTES);
      const analyzed = analyzePageContent({ html: text, bookmarkTitle: item.bookmark_title, originalUrl: item.original_url, finalUrl });
      return { ...item, final_url: finalUrl, http_status: resp.status, check_result: analyzed.check_result, is_valid: analyzed.is_valid, extracted_summary: analyzed.extracted_summary, wayback_fallback_url: null, checked_at: nowIso() };
    }
    return { ...item, final_url: finalUrl, http_status: resp.status, check_result: CHECK_RESULT.DEAD_UNREACHABLE, is_valid: false, extracted_summary: '', wayback_fallback_url: null, checked_at: nowIso() };
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    const isSsl = /cert|ssl|tls/i.test(`${err?.message || ''} ${err?.cause?.message || ''}`);
    const status = isAbort ? CHECK_RESULT.TIMEOUT : (isSsl ? CHECK_RESULT.SSL_ERROR : CHECK_RESULT.DEAD_UNREACHABLE);
    return { ...item, final_url: item.original_url, http_status: 0, check_result: status, is_valid: false, extracted_summary: '', wayback_fallback_url: null, checked_at: nowIso() };
  } finally {
    clearTimeout(timer);
  }
}

console.log(`\nRunning live HTTP check on first ${limit} bookmarks...`);
const target = parsed.items.slice(0, limit);
const results = [];
for (const item of target) {
  const rec = await checkUrl(item);
  results.push(rec);
  console.log(`  [${rec.check_result}] (${rec.http_status}) ${rec.bookmark_title} -> ${rec.original_url}`);
}

const outDir = path.join(__dirname, 'output');
fs.mkdirSync(outDir, { recursive: true });
const jsonPath = path.join(outDir, 'sample-report.json');
const mdPath = path.join(outDir, 'sample-report.md');
fs.writeFileSync(jsonPath, exportToJsonString(results), 'utf8');
fs.writeFileSync(mdPath, exportToMarkdownString(results), 'utf8');

console.log('\nSummary:', computeSummary(results));
console.log(`Saved JSON report: ${jsonPath}`);
console.log(`Saved Markdown report: ${mdPath}`);
