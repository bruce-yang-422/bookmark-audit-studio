(() => {
  const SUPPORTED_LOCALES = [
    { code: 'zh-TW', htmlLang: 'zh-Hant', nativeLabel: '繁體中文', shortLabel: '繁體中文', banner: './assets/banner.svg' },
    { code: 'en', htmlLang: 'en', nativeLabel: 'English', shortLabel: 'English', banner: './assets/banner.en.svg' },
    { code: 'id', htmlLang: 'id', nativeLabel: 'Bahasa Indonesia', shortLabel: 'Bahasa ID', banner: './assets/banner.en.svg' },
    { code: 'vi', htmlLang: 'vi', nativeLabel: 'Tiếng Việt', shortLabel: 'Tiếng Việt', banner: './assets/banner.en.svg' },
    { code: 'th', htmlLang: 'th', nativeLabel: 'ภาษาไทย', shortLabel: 'ภาษาไทย', banner: './assets/banner.en.svg' },
    { code: 'ja', htmlLang: 'ja', nativeLabel: '日本語', shortLabel: '日本語', banner: './assets/banner.en.svg' },
    { code: 'ko', htmlLang: 'ko', nativeLabel: '한국어', shortLabel: '한국어', banner: './assets/banner.en.svg' },
    { code: 'zh-CN', htmlLang: 'zh-CN', nativeLabel: '简体中文', shortLabel: '简体中文', banner: './assets/banner.svg' },
    { code: 'de', htmlLang: 'de', nativeLabel: 'Deutsch', shortLabel: 'Deutsch', banner: './assets/banner.en.svg' },
    { code: 'fr', htmlLang: 'fr', nativeLabel: 'Français', shortLabel: 'Français', banner: './assets/banner.en.svg' },
    { code: 'es', htmlLang: 'es', nativeLabel: 'Español', shortLabel: 'Español', banner: './assets/banner.en.svg' },
    { code: 'pt-BR', htmlLang: 'pt-BR', nativeLabel: 'Português (Brasil)', shortLabel: 'PT-BR', banner: './assets/banner.en.svg' },
    { code: 'pt-PT', htmlLang: 'pt-PT', nativeLabel: 'Português (Portugal)', shortLabel: 'PT-PT', banner: './assets/banner.en.svg' }
  ];

  const locales = {};

  function normalizeLocale(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/_/g, '-');
    const lower = cleaned.toLowerCase();

    const exact = SUPPORTED_LOCALES.find((item) => item.code.toLowerCase() === lower);
    if (exact) return exact.code;

    if (lower === 'zh' || lower.startsWith('zh-hant') || lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-mo')) {
      return 'zh-TW';
    }
    if (lower.startsWith('zh-hans') || lower.startsWith('zh-cn') || lower.startsWith('zh-sg')) {
      return 'zh-CN';
    }
    if (lower === 'pt-pt' || lower.startsWith('pt-pt')) return 'pt-PT';
    if (lower === 'pt' || lower.startsWith('pt-')) return 'pt-BR';

    const base = lower.split('-')[0];
    const baseMatch = SUPPORTED_LOCALES.find((item) => item.code.toLowerCase() === base);
    return baseMatch ? baseMatch.code : null;
  }

  function detectInitialLocale() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = normalizeLocale(params.get('lang'));
      if (fromUrl) return fromUrl;
    } catch {
      /* Ignore URL parsing errors */
    }

    try {
      const saved = normalizeLocale(localStorage.getItem('bas_site_lang'));
      if (saved) return saved;
    } catch {
      /* Ignore storage access errors */
    }

    const candidates = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const candidate of candidates) {
      const matched = normalizeLocale(candidate);
      if (matched) return matched;
    }
    return 'zh-TW';
  }

  function register(code, bundle) {
    locales[code] = bundle;
  }

  function getMeta(code) {
    return SUPPORTED_LOCALES.find((item) => item.code === code) || SUPPORTED_LOCALES[0];
  }

  window.BAS_I18N = {
    SUPPORTED_LOCALES,
    locales,
    register,
    normalizeLocale,
    detectInitialLocale,
    getMeta
  };
})();
