import { DEFAULT_CLASSIFICATION_RULES } from './constants.js';

const DEFAULT_TAG_RULES = [
  ['AI 工具', /\b(?:chatgpt|openai|claude|gemini|grok|perplexity|notebooklm|generative ai)\b|生成式 AI|人工智慧/i],
  ['開發工具', /\b(?:github|gitlab|stackoverflow|vscode|visual studio code|sdk|api reference)\b|開發工具|程式開發/i],
  ['數據分析', /\b(?:bigquery|looker studio|metabase|data analytics|analytics dashboard)\b|數據分析|資料視覺化/i],
  ['設計', /\b(?:figma|dribbble|behance|canva|graphic design)\b|平面設計|視覺設計/i],
  ['辦公協作', /\b(?:google sheets|google docs|notion|slack|microsoft teams)\b|試算表|團隊協作/i],
  ['電商購物', /\b(?:shopee|pchome|ruten|amazon|ecommerce)\b|蝦皮|購物商城|電子商務/i],
  ['社群媒體', /\b(?:facebook|instagram|threads\.net|linkedin|reddit)\b|社群媒體/i],
  ['學習資源', /\b(?:coursera|khanacademy|udemy|tutorial|online course)\b|教學課程|線上課程/i],
  ['自動化', /\b(?:n8n|zapier|workflow automation)\b|自動化/i],
];

export function suggestBookmarkTags(bookmark) {
  const metadata = [bookmark.original_url, bookmark.final_url, bookmark.bookmark_title, bookmark.page_title].join(' ');
  const summary = bookmark.extracted_summary || '';
  return DEFAULT_TAG_RULES
    .map(([tag, pattern]) => ({ tag, score: pattern.test(metadata) ? 2 : Number(pattern.test(summary)) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
    .map(({ tag }) => tag);
}

/**
 * Derive an initial fallback category from the bookmark's original folder_path
 * (e.g., "書籤列 / 攝影 / 婚禮攝影" -> "攝影").
 */
export function mapFolderToCategory(folderPath) {
  if (!folderPath || folderPath === '未分類') return '未分類';
  const ignoredRoots = new Set(['書籤列', 'Bookmarks Bar', '其他書籤', 'Other Bookmarks', '行動版書籤', 'Mobile Bookmarks', 'Link']);
  const parts = String(folderPath)
    .split(' / ')
    .map((p) => p.trim())
    .filter(Boolean);

  const meaningful = parts.filter((p) => !ignoredRoots.has(p));
  if (meaningful.length > 0) {
    return meaningful[0];
  }
  return '未分類';
}

/**
 * Rule-based classifier scoring folder_path, bookmark_title, page_title, URL, and extracted_summary.
 * Optionally falls back to folder_path mapping when no keyword rule matches.
 */
export function classifyBookmark(record, rules = DEFAULT_CLASSIFICATION_RULES, { mapFolderFallback = false } = {}) {
  const activeRules = (Array.isArray(rules) ? rules : DEFAULT_CLASSIFICATION_RULES).filter(
    (r) => r && r.enabled !== false && Array.isArray(r.keywords) && r.keywords.length > 0
  );

  const folderText = (record.folder_path || '').toLowerCase();
  const titleText = `${record.bookmark_title || ''} ${record.page_title || ''}`.toLowerCase();
  const urlText = `${record.original_url || ''} ${record.final_url || ''}`.toLowerCase();
  const summaryText = (record.extracted_summary || '').toLowerCase();

  let bestRule = null;
  let bestScore = 0;

  for (const rule of activeRules) {
    let score = 0;
    for (const rawKw of rule.keywords) {
      const kw = String(rawKw || '').trim().toLowerCase();
      if (!kw) continue;

      if (folderText.includes(kw)) score += 4;
      if (titleText.includes(kw)) score += 3;
      if (urlText.includes(kw)) score += 2;
      if (summaryText.includes(kw)) score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }

  if (bestRule) return bestRule.name;
  if (mapFolderFallback) return mapFolderToCategory(record.folder_path);
  return '未分類';
}

/**
 * Batch-classify records using keyword rules while respecting manually locked categories.
 */
export function classifyAllRecords(records, rules = DEFAULT_CLASSIFICATION_RULES, { forceOverwrite = false, mapFolderFallback = false } = {}) {
  return (records || []).map((rec) => {
    if (!forceOverwrite && rec.category_locked && rec.category && rec.category !== '未分類') {
      return rec;
    }
    return {
      ...rec,
      category: classifyBookmark(rec, rules, { mapFolderFallback }),
    };
  });
}

/**
 * Optional AI-assisted batch classification (Gemini, OpenAI, or Claude) for valid unclassified bookmarks.
 */
export async function classifyBatchWithAI(items, { provider, apiKey, model, existingCategories = [] }) {
  if (!apiKey || !provider || provider === 'none') {
    throw new Error('請先於系統設定頁填入 Gemini、OpenAI 或 Claude API Key');
  }
  if (!items || items.length === 0) return [];

  const catList = existingCategories.length > 0
    ? existingCategories.join('、')
    : 'AI 工具、開發技術、工具軟體、設計靈感、購物電商、閱讀學習、生活美食、社群網誌';

  const compactInput = items.map((x) => ({
    id: x.id,
    folder_path: x.folder_path,
    bookmark_title: x.bookmark_title,
    page_title: x.page_title || '',
    url: x.final_url || x.original_url,
    summary: (x.extracted_summary || '').slice(0, 300),
  }));

  const prompt = [
    '你是網站書籤分類專家。請根據每個書籤的標題、資料夾路徑、網址與 300 字摘要，為每筆資料指派一個最適合的繁體中文分類（優先從既有分類中選擇：' + catList + '，若都不適用可自訂簡短 2~4 字分類名）以及 1~3 個簡短標籤（tags）。',
    '資料夾路徑只可作為分類參考。標籤須依網站網址、標題與摘要的內容判斷，不可由資料夾名稱推導。',
    '請嚴格只回傳 JSON 陣列，格式如下（不要加上任何 Markdown 圍欄或額外說明）：',
    '[{"id":"bm_1","category":"開發技術","tags":["前端","渲染"]}]',
    '待分類清單：',
    JSON.stringify(compactInput),
  ].join('\n');

  let rawText = '';

  if (provider === 'gemini') {
    const targetModel = model || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    });
    if (!resp.ok) {
      throw new Error(`Gemini API 錯誤 (HTTP ${resp.status})`);
    }
    const json = await resp.json();
    rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  } else if (provider === 'openai') {
    const targetModel = model || 'gpt-6-luna';
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: targetModel,
        temperature: 0.2,
        messages: [
          { role: 'system', content: 'You are a precise bookmark classifier. Return valid JSON array only.' },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`OpenAI API 錯誤 (HTTP ${resp.status})`);
    }
    const json = await resp.json();
    rawText = json?.choices?.[0]?.message?.content || '[]';
  } else if (provider === 'claude') {
    const targetModel = model || 'claude-haiku-5-5';
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 2048,
        temperature: 0.2,
        system: 'You are a precise bookmark classifier. Return valid JSON array only without markdown fences.',
        messages: [
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`Claude API 錯誤 (HTTP ${resp.status})`);
    }
    const json = await resp.json();
    const textBlock = Array.isArray(json?.content)
      ? json.content.find((b) => b && b.type === 'text')
      : null;
    rawText = textBlock?.text || '[]';
  } else {
    throw new Error(`不支援的 AI 供應商：${provider}`);
  }

  const stripped = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  const arrayMatch = stripped.match(/\[[\s\S]*\]/);
  const parsed = JSON.parse(arrayMatch ? arrayMatch[0] : stripped);
  return Array.isArray(parsed) ? parsed : [];
}
