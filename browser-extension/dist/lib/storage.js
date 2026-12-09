import { DEFAULT_CLASSIFICATION_RULES, DEFAULT_SETTINGS, STORAGE_KEYS } from './constants.js';

const RETIRED_MODEL_UPGRADES = {
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash': 'gemini-3.6-flash',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gpt-4o-mini': 'gpt-6-luna',
  'gpt-4.1-mini': 'gpt-6-luna',
  'gpt-4.1-nano': 'gpt-6-luna',
  'gpt-5-mini': 'gpt-6.1-terra',
  'gpt-5-nano': 'gpt-6-luna',
  'claude-sonnet-4-20250514': 'claude-sonnet-5-5',
  'claude-3-5-haiku-latest': 'claude-haiku-5-5',
  'claude-3-5-sonnet-latest': 'claude-sonnet-5-5',
};

export async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const merged = { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };
  if (merged.aiModel && RETIRED_MODEL_UPGRADES[merged.aiModel]) {
    merged.aiModel = RETIRED_MODEL_UPGRADES[merged.aiModel];
  }
  return merged;
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function loadJobMeta() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.JOB_META);
  return data[STORAGE_KEYS.JOB_META] || null;
}

export async function saveJobMeta(meta) {
  await chrome.storage.local.set({ [STORAGE_KEYS.JOB_META]: meta });
}

export async function loadClassificationRules() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CLASSIFICATION_RULES);
  const stored = data[STORAGE_KEYS.CLASSIFICATION_RULES];
  if (Array.isArray(stored) && stored.length > 0) {
    return stored;
  }
  return DEFAULT_CLASSIFICATION_RULES.map((r) => ({ ...r, keywords: [...r.keywords] }));
}

export async function saveClassificationRules(rules) {
  await chrome.storage.local.set({ [STORAGE_KEYS.CLASSIFICATION_RULES]: rules });
  return rules;
}

export async function clearJobMeta() {
  await chrome.storage.local.remove([STORAGE_KEYS.JOB_META]);
}
