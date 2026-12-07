import { DEFAULT_CLASSIFICATION_RULES, DEFAULT_SETTINGS } from './constants.js';

export const CONFIG_SCHEMA_NAME = 'bookmark-audit-studio-config';
export const CONFIG_SCHEMA_VERSION = 1;

const ALLOWED_AI_PROVIDERS = new Set(['none', 'gemini', 'openai', 'claude']);
const ALLOWED_PAGE_SIZES = new Set([25, 50, 100]);
const ALLOWED_SORT_FIELDS = new Set(['bookmark_title', 'folder_path', 'category', 'check_result', 'checked_at']);
const ALLOWED_SORT_DIRS = new Set(['asc', 'desc']);
const ALLOWED_GROUP_BY = new Set(['category', 'folder']);

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeColor(color, fallback = '#2563eb') {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || '').trim()) ? String(color).trim() : fallback;
}

/**
 * Sanitize operational & UI preference settings object.
 */
export function sanitizeSettings(input = {}, baseSettings = DEFAULT_SETTINGS) {
  const base = { ...DEFAULT_SETTINGS, ...(baseSettings || {}) };
  const src = input && typeof input === 'object' ? input : {};

  const provider = ALLOWED_AI_PROVIDERS.has(src.aiProvider) ? src.aiProvider : base.aiProvider;
  const pageSize = ALLOWED_PAGE_SIZES.has(Number(src.uiPageSize)) ? Number(src.uiPageSize) : base.uiPageSize;
  const sortField = ALLOWED_SORT_FIELDS.has(src.uiSortField) ? src.uiSortField : base.uiSortField;
  const sortDir = ALLOWED_SORT_DIRS.has(src.uiSortDir) ? src.uiSortDir : base.uiSortDir;
  const defaultExportGroupBy = ALLOWED_GROUP_BY.has(src.defaultExportGroupBy)
    ? src.defaultExportGroupBy
    : base.defaultExportGroupBy;

  // Preserve current local API key if imported file omitted or left it blank
  const importedKey = typeof src.aiApiKey === 'string' ? src.aiApiKey.trim() : '';
  const aiApiKey = importedKey ? importedKey : (base.aiApiKey || '');

  return {
    concurrency: clampInt(src.concurrency, 1, 10, base.concurrency),
    timeoutSeconds: clampInt(src.timeoutSeconds, 3, 30, base.timeoutSeconds),
    enableWayback: typeof src.enableWayback === 'boolean' ? src.enableWayback : base.enableWayback,
    fetchWaybackSummary: typeof src.fetchWaybackSummary === 'boolean' ? src.fetchWaybackSummary : base.fetchWaybackSummary,
    enableWafTabFallback: typeof src.enableWafTabFallback === 'boolean' ? src.enableWafTabFallback : base.enableWafTabFallback,
    enableTimeoutRetry: typeof src.enableTimeoutRetry === 'boolean' ? src.enableTimeoutRetry : base.enableTimeoutRetry,
    deduplicateUrls: typeof src.deduplicateUrls === 'boolean' ? src.deduplicateUrls : base.deduplicateUrls,
    autoClassifyOnScan: typeof src.autoClassifyOnScan === 'boolean' ? src.autoClassifyOnScan : base.autoClassifyOnScan,
    mapFolderToInitialCategory:
      typeof src.mapFolderToInitialCategory === 'boolean'
        ? src.mapFolderToInitialCategory
        : base.mapFolderToInitialCategory,
    aiProvider: provider,
    aiModel: typeof src.aiModel === 'string' && src.aiModel.trim() ? src.aiModel.trim() : base.aiModel,
    aiApiKey,
    uiPageSize: pageSize,
    uiSortField: sortField,
    uiSortDir: sortDir,
    defaultExportGroupBy,
  };
}

/**
 * Sanitize classification rules list.
 */
export function sanitizeClassificationRules(rulesInput) {
  if (!Array.isArray(rulesInput)) return null;
  const cleaned = [];
  const seenIds = new Set();

  for (let i = 0; i < rulesInput.length; i++) {
    const r = rulesInput[i];
    if (!r || typeof r !== 'object') continue;
    const name = String(r.name || '').trim();
    const rawKeywords = Array.isArray(r.keywords)
      ? r.keywords
      : typeof r.keywords === 'string'
        ? r.keywords.split(/[,，]/)
        : [];
    const keywords = [...new Set(rawKeywords.map((k) => String(k || '').trim()).filter(Boolean))];
    if (!name || keywords.length === 0) continue;

    let id = String(r.id || `rule_imported_${i + 1}`).trim();
    if (!id || seenIds.has(id)) {
      id = `rule_imported_${i + 1}_${cleaned.length + 1}`;
    }
    seenIds.add(id);

    cleaned.push({
      id,
      name,
      color: sanitizeColor(r.color, '#2563eb'),
      enabled: r.enabled !== false,
      keywords,
    });
  }

  return cleaned;
}

/**
 * Build structured export payload containing all personalized settings & classification rules.
 */
export function buildConfigExportPayload({
  settings = DEFAULT_SETTINGS,
  classificationRules = DEFAULT_CLASSIFICATION_RULES,
  includeApiKey = false,
  exportTime = new Date(),
} = {}) {
  const safeSettings = sanitizeSettings(settings, DEFAULT_SETTINGS);
  const exportedSettings = { ...safeSettings };
  if (!includeApiKey) {
    exportedSettings.aiApiKey = '';
  }

  const isoTime = exportTime instanceof Date ? exportTime.toISOString().replace(/\.\d{3}Z$/, 'Z') : String(exportTime);

  return {
    schema: CONFIG_SCHEMA_NAME,
    schema_version: CONFIG_SCHEMA_VERSION,
    exported_at: isoTime,
    includes_api_key: Boolean(includeApiKey && safeSettings.aiApiKey),
    settings: exportedSettings,
    classification_rules: (classificationRules || []).map((r) => ({
      id: r.id,
      name: r.name,
      color: sanitizeColor(r.color),
      enabled: r.enabled !== false,
      keywords: Array.isArray(r.keywords) ? [...r.keywords] : [],
    })),
  };
}

export function exportConfigToJsonString(options = {}) {
  return JSON.stringify(buildConfigExportPayload(options), null, 2);
}

/**
 * Parse and validate an imported configuration JSON string.
 * Supports full config payloads as well as partial settings-only or rules-only files.
 */
export function parseAndValidateConfigJson(jsonText, { currentSettings = DEFAULT_SETTINGS, currentRules = DEFAULT_CLASSIFICATION_RULES } = {}) {
  if (!jsonText || typeof jsonText !== 'string') {
    throw new Error('設定檔內容為空');
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式無效，請確認檔案未損毀');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('設定檔根層必須為 JSON 物件');
  }

  const hasSettings = parsed.settings && typeof parsed.settings === 'object';
  const hasRules = Array.isArray(parsed.classification_rules);

  if (!hasSettings && !hasRules) {
    throw new Error('找不到有效的 settings 或 classification_rules 欄位');
  }

  const nextSettings = hasSettings
    ? sanitizeSettings(parsed.settings, currentSettings)
    : sanitizeSettings(currentSettings, DEFAULT_SETTINGS);

  const sanitizedRules = hasRules ? sanitizeClassificationRules(parsed.classification_rules) : null;
  if (hasRules && (!sanitizedRules || sanitizedRules.length === 0)) {
    throw new Error('classification_rules 內沒有有效的分類規則（每筆需包含名稱與至少一個關鍵字）');
  }

  const nextRules = sanitizedRules || currentRules;

  return {
    settings: nextSettings,
    classificationRules: nextRules,
    importedSettings: hasSettings,
    importedRulesCount: hasRules ? nextRules.length : 0,
  };
}
