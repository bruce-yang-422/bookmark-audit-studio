export const CHECK_RESULT = Object.freeze({
  UNCHECKED: 'UNCHECKED',
  VALID: 'VALID',
  DEAD_404: 'DEAD_404',
  DEAD_UNREACHABLE: 'DEAD_UNREACHABLE',
  TIMEOUT: 'TIMEOUT',
  SSL_ERROR: 'SSL_ERROR',
  SOFT_404_PARKED: 'SOFT_404_PARKED',
  DOMAIN_CHANGED: 'DOMAIN_CHANGED',
  BLOCKED_WAF: 'BLOCKED_WAF',
});

export const CHECK_RESULT_META = Object.freeze({
  [CHECK_RESULT.UNCHECKED]: {
    label: '尚未檢測',
    hint: '尚未進行連線檢測',
    isValid: 'unknown',
    badge: '⏳',
    color: '#64748b',
  },
  [CHECK_RESULT.VALID]: {
    label: '正常有效',
    hint: '網站可正常開啟並通過內容真實性驗證',
    isValid: true,
    badge: '✅',
    color: '#16a34a',
  },
  [CHECK_RESULT.DEAD_404]: {
    label: '頁面不存在',
    hint: '網頁已移除或網址失效（HTTP 404 / 410）',
    isValid: false,
    badge: '❌',
    color: '#dc2626',
  },
  [CHECK_RESULT.DEAD_UNREACHABLE]: {
    label: '無法連線',
    hint: '網域已過期、伺服器關閉或 DNS 無法解析',
    isValid: false,
    badge: '❌',
    color: '#991b1b',
  },
  [CHECK_RESULT.TIMEOUT]: {
    label: '連線逾時',
    hint: '超過等待時間無回應，建議稍後重試',
    isValid: false,
    badge: '⏱️',
    color: '#d97706',
  },
  [CHECK_RESULT.SSL_ERROR]: {
    label: '安全憑證異常',
    hint: 'HTTPS 加密憑證過期或無效，建議人工開啟確認',
    isValid: false,
    badge: '🔒',
    color: '#ca8a04',
  },
  [CHECK_RESULT.SOFT_404_PARKED]: {
    label: '網域停泊／待售',
    hint: '雖回傳正常但內容為網域出售、停泊廣告或假性 404',
    isValid: false,
    badge: '🅿️',
    color: '#7c3aed',
  },
  [CHECK_RESULT.DOMAIN_CHANGED]: {
    label: '網站已易主／轉址',
    hint: '原服務已關閉並跳轉至其他網站，或網域疑似易主',
    isValid: false,
    badge: '⚠️',
    color: '#ea580c',
  },
  [CHECK_RESULT.BLOCKED_WAF]: {
    label: '防護阻擋（待確認）',
    hint: '網站啟用 Cloudflare / 防機器人驗證，建議直接點擊確認',
    isValid: 'unknown',
    badge: '🛡️',
    color: '#2563eb',
  },
});

export function getStatusLabel(code) {
  return CHECK_RESULT_META[code]?.label || code || '尚未檢測';
}

export function resolveStatusCode(input) {
  const raw = String(input || '').trim();
  if (!raw) return CHECK_RESULT.UNCHECKED;
  const upper = raw.toUpperCase();
  if (CHECK_RESULT_META[upper]) return upper;
  for (const [code, meta] of Object.entries(CHECK_RESULT_META)) {
    if (raw === meta.label || raw.includes(meta.label) || upper.includes(code)) {
      return code;
    }
  }
  return CHECK_RESULT.UNCHECKED;
}

export const SCAN_STATUS_LIST = Object.freeze([
  CHECK_RESULT.VALID,
  CHECK_RESULT.DEAD_404,
  CHECK_RESULT.DEAD_UNREACHABLE,
  CHECK_RESULT.TIMEOUT,
  CHECK_RESULT.SSL_ERROR,
  CHECK_RESULT.SOFT_404_PARKED,
  CHECK_RESULT.DOMAIN_CHANGED,
  CHECK_RESULT.BLOCKED_WAF,
]);

export const AI_MODEL_PRESETS = Object.freeze({
  gemini: [
    { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（輕量最省，推薦）' },
    { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite（輕量備選）' },
    { id: 'gemini-3.6-flash', label: 'gemini-3.6-flash（標準均衡）' },
    { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash（最新高速）' },
  ],
  openai: [
    { id: 'gpt-6-luna', label: 'gpt-6-luna（超輕量便宜 $0.10/1M，推薦）' },
    { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra（高速均衡）' },
    { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol（進階推理）' },
  ],
  claude: [
    { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5（輕量最快最省，推薦）' },
    { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5（標準均衡）' },
    { id: 'claude-haiku-4-5', label: 'claude-haiku-4-5（舊版相容）' },
  ],
});

export const DEFAULT_SETTINGS = Object.freeze({
  concurrency: 4,
  timeoutSeconds: 8,
  enableWayback: true,
  fetchWaybackSummary: true,
  enableWafTabFallback: true,
  enableTimeoutRetry: true,
  deduplicateUrls: false,
  autoClassifyOnScan: true,
  mapFolderToInitialCategory: true,
  // Optional AI LLM Classification settings (Section 2.5)
  aiProvider: 'none', // 'none' | 'gemini' | 'openai' | 'claude'
  aiApiKey: '',
  aiModel: 'gemini-3.5-flash-lite',
  // Personalized UI preferences
  uiPageSize: 50,
  uiSortField: 'checked_at',
  uiSortDir: 'desc',
  defaultExportGroupBy: 'category',
});

export const DEFAULT_CLASSIFICATION_RULES = Object.freeze([
  {
    id: 'rule_ai',
    name: 'AI 工具',
    color: '#7c3aed',
    enabled: true,
    keywords: ['ai', 'chatgpt', 'openai', 'claude', 'gemini', 'grok', 'perplexity', 'notebooklm', 'cursor', 'napkin', 'gamma', 'lovable', 'aistudio', 'ai工具', '人工智能', '生成式'],
  },
  {
    id: 'rule_dev',
    name: '開發技術',
    color: '#2563eb',
    enabled: true,
    keywords: ['github', 'gitlab', 'stackoverflow', 'developer', 'api', 'docs', 'sdk', 'code', 'linux', 'python', 'javascript', '前端', '後端', '程式', '開發', '架構'],
  },
  {
    id: 'rule_tools',
    name: '工具軟體',
    color: '#0891b2',
    enabled: true,
    keywords: ['notion', 'drive.google', 'spreadsheets', 'canva', 'calendar', 'timetree', '短網址', '產生器', '查詢', '工具', '試算', '氣象', 'webatm', 'icloud', 'mega'],
  },
  {
    id: 'rule_design',
    name: '設計靈感',
    color: '#db2777',
    enabled: true,
    keywords: ['figma', 'dribbble', '攝影', '設計', 'flickr', 'uxpin', 'ui', 'ux', '靈感', '平面設計', '美學', '圖庫', '相簿', '婚禮攝影', 'photo'],
  },
  {
    id: 'rule_shopping',
    name: '購物電商',
    color: '#ea580c',
    enabled: true,
    keywords: ['shopping', 'pchome', 'amazon', 'ruten', '拍賣', '購物', '商城', '網購', '優惠', '店家', '賣場'],
  },
  {
    id: 'rule_learning',
    name: '閱讀學習',
    color: '#16a34a',
    enabled: true,
    keywords: ['閱讀', '學習', 'wikipedia', '維基百科', 'voicetube', 'tedx', 'skills.google', '課程', '教學', '攻略', '百科', '知識'],
  },
  {
    id: 'rule_life',
    name: '生活美食',
    color: '#ca8a04',
    enabled: true,
    keywords: ['食記', '美食', '食譜', '餐廳', '旅遊', '航班', 'flightaware', '麥當勞', 'foodpanda', '生活', '農民曆', '風水'],
  },
  {
    id: 'rule_social',
    name: '社群網誌',
    color: '#4f46e5',
    enabled: true,
    keywords: ['facebook', 'pixnet', 'blogspot', 'xuite', '網誌', '部落格', '論壇', '討論區', 'forum', 'youtube', '社群', '新聞'],
  },
]);

export const MAX_HTML_BYTES = 50 * 1024; // 50KB
export const MAX_SUMMARY_LENGTH = 300; // 300 chars

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'bm_v2_settings',
  JOB_META: 'bm_v2_job_meta',
  CLASSIFICATION_RULES: 'bm_v2_classification_rules',
});

export const MSG_TYPE = Object.freeze({
  // Dashboard -> Background
  GET_DASHBOARD_STATE: 'GET_DASHBOARD_STATE',
  SAVE_SETTINGS: 'SAVE_SETTINGS',
  IMPORT_BOOKMARKS_HTML: 'IMPORT_BOOKMARKS_HTML',
  IMPORT_BROWSER_BOOKMARKS: 'IMPORT_BROWSER_BOOKMARKS',
  START_SCAN: 'START_SCAN',
  PAUSE_SCAN: 'PAUSE_SCAN',
  RESUME_SCAN: 'RESUME_SCAN',
  RETRY_TIMEOUTS: 'RETRY_TIMEOUTS',
  RESET_ALL_DATA: 'RESET_ALL_DATA',
  // Bookmark Catalog & Organizer CRUD & Classification
  UPDATE_RECORD: 'UPDATE_RECORD',
  BULK_UPDATE_RECORDS: 'BULK_UPDATE_RECORDS',
  DELETE_RECORDS: 'DELETE_RECORDS',
  DELETE_FROM_CHROME_BOOKMARKS: 'DELETE_FROM_CHROME_BOOKMARKS',
  RECHECK_RECORDS: 'RECHECK_RECORDS',
  GET_POPUP_CONTEXT: 'GET_POPUP_CONTEXT',
  SAVE_POPUP_BOOKMARK: 'SAVE_POPUP_BOOKMARK',
  REMOVE_POPUP_BOOKMARK: 'REMOVE_POPUP_BOOKMARK',
  OPEN_DASHBOARD: 'OPEN_DASHBOARD',
  SAVE_CLASSIFICATION_RULES: 'SAVE_CLASSIFICATION_RULES',
  RUN_AUTO_CLASSIFY: 'RUN_AUTO_CLASSIFY',
  RUN_AI_CLASSIFY: 'RUN_AI_CLASSIFY',
  EXPORT_DATA: 'EXPORT_DATA',
  EXPORT_CONFIG: 'EXPORT_CONFIG',
  IMPORT_CONFIG: 'IMPORT_CONFIG',
  IMPORT_BOOKMARKS_JSON: 'IMPORT_BOOKMARKS_JSON',
  IMPORT_BOOKMARKS_CSV: 'IMPORT_BOOKMARKS_CSV',
  // Live Chrome Bookmark Folder & Two-Way Sync Operations
  GET_CHROME_FOLDERS: 'GET_CHROME_FOLDERS',
  CREATE_CHROME_FOLDER: 'CREATE_CHROME_FOLDER',
  RENAME_CHROME_FOLDER: 'RENAME_CHROME_FOLDER',
  MOVE_CHROME_FOLDER: 'MOVE_CHROME_FOLDER',
  DELETE_CHROME_FOLDER: 'DELETE_CHROME_FOLDER',
  CREATE_BOOKMARK: 'CREATE_BOOKMARK',
  MOVE_RECORDS_TO_FOLDER: 'MOVE_RECORDS_TO_FOLDER',
  SYNC_TO_CHROME_BOOKMARKS: 'SYNC_TO_CHROME_BOOKMARKS',
  // Background -> Offscreen
  OFFSCREEN_PARSE_BOOKMARKS: 'OFFSCREEN_PARSE_BOOKMARKS',
  OFFSCREEN_ANALYZE_HTML: 'OFFSCREEN_ANALYZE_HTML',
  // Background -> Dashboard broadcast
  STATE_UPDATED: 'STATE_UPDATED',
});

export const SOFT_404_KEYWORDS = [
  'this domain is for sale',
  'domain is for sale',
  'buy this domain',
  'domain may be for sale',
  'domain name is for sale',
  'make an offer on this domain',
  'inquire about this domain',
  'domain parked',
  'parked free, courtesy of',
  'godaddy domain',
  'sedo domain parking',
  'hugedomains.com',
  'dan.com',
  'afternic',
  'bodis.com',
  'parkingcrew',
  'domain expired',
  'this domain has expired',
  'website is currently unavailable',
  'account suspended',
  'this account has been suspended',
  'future home of something quite cool',
  'apache2 ubuntu default page',
  'welcome to nginx!',
  'has been informing visitors about topics such as',
  'find the best information and most relevant links on all topics',
  '此網域正在出售',
  '此域名正在出售',
  '該域名正在出售',
  '網域出售',
  '域名出售',
  '購買此網域',
  '购买此域名',
  '網域已過期',
  '域名已过期',
  '網站已關閉',
  '网站已关闭',
  '帳號已停用',
  '您所查詢的網頁不存在',
  '您訪問的頁面不存在',
  '您访问的页面不存在',
  '找不到您要的網頁',
  '找不到頁面',
  '查無此頁',
  '頁面不存在',
  '页面不存在',
];

export const SOFT_404_TITLE_PATTERNS = [
  /^\s*404\b/i,
  /\b404\s*(not\s*found|error|頁面不存在|找不到)/i,
  /\bpage\s*not\s*found\b/i,
  /\bnot\s*found\b\s*$/i,
  /\bdomain\s*(is\s*)?(for\s*sale|parked|expired)\b/i,
  /\bbuy\s*this\s*domain\b/i,
  /\baccount\s*suspended\b/i,
  /找不到網頁|找不到頁面|頁面不存在|页面不存在|網域出售|域名出售/,
];

export const PARKING_HOST_PATTERNS = [
  /(^|\.)hugedomains\.com$/i,
  /(^|\.)sedoparking\.com$/i,
  /(^|\.)sedo\.com$/i,
  /(^|\.)dan\.com$/i,
  /(^|\.)afternic\.com$/i,
  /(^|\.)bodis\.com$/i,
  /(^|\.)parkingcrew\.net$/i,
  /(^|\.)domainmarket\.com$/i,
  /(^|\.)above\.com$/i,
  /^ww\d+\./i,
];

export const WAF_CHALLENGE_PATTERNS = [
  /just a moment\.{0,3}/i,
  /^\s*(請稍候|请稍候|稍等一下|正在驗證|正在验证|正在檢查您的瀏覽器|正在检查您的浏览器)/i,
  /瀏覽器安全檢查中|浏览器安全检查中|安全檢查中\.{0,3}/i,
  /please wait while we verify your browser/i,
  /verify your browser window/i,
  /checking if the site connection is secure/i,
  /enable javascript and cookies to continue/i,
  /attention required!\s*\|\s*cloudflare/i,
  /checking your browser before accessing/i,
  /please enable cookies.*cloudflare/i,
  /cf-browser-verification/i,
  /verify you are human|人機驗證|人机验证/i,
  /access denied.*edgesuite|akamai/i,
  /ddos-guard/i,
  /incapsula incident id/i,
  /sucuri website firewall/i,
];
