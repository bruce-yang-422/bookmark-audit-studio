(() => {
  const i18n = window.BAS_PRIVACY_I18N;
  if (!i18n) return;

  let currentLocale = i18n.detectInitialLocale();
  let currentTheme = (() => {
    try {
      const stored = localStorage.getItem('bas_site_theme');
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {
      /* Ignore storage access errors */
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  })();

  function getBundle(code = currentLocale) {
    return i18n.locales[code] || i18n.locales['zh-TW'] || i18n.locales.en;
  }

  function applyTheme(theme) {
    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('bas_site_theme', theme);
    } catch {
      /* Ignore storage access errors */
    }
    const sun = document.getElementById('themeIconSun');
    const moon = document.getElementById('themeIconMoon');
    if (sun) sun.style.display = theme === 'dark' ? 'block' : 'none';
    if (moon) moon.style.display = theme === 'dark' ? 'none' : 'block';
  }

  function buildLangMenu() {
    const dropdown = document.getElementById('langDropdown');
    if (!dropdown) return;

    dropdown.innerHTML = i18n.SUPPORTED_LOCALES.map((item) => `
      <button type="button" class="lang-option" role="menuitemradio" aria-checked="false" data-locale="${item.code}">
        <span>${item.nativeLabel}</span>
        <span class="lang-option-code">${item.code}</span>
      </button>
    `).join('');

    dropdown.querySelectorAll('.lang-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyLocale(btn.getAttribute('data-locale'));
        closeLangMenu();
      });
    });
  }

  function openLangMenu() {
    const menu = document.getElementById('langMenu');
    const trigger = document.getElementById('langToggle');
    if (!menu || !trigger) return;
    menu.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
  }

  function closeLangMenu() {
    const menu = document.getElementById('langMenu');
    const trigger = document.getElementById('langToggle');
    if (!menu || !trigger) return;
    menu.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
  }

  const LAST_UPDATED_UTC = new Date(Date.UTC(2026, 11, 8));

  function formatLocalizedDate(htmlLang) {
    try {
      return new Intl.DateTimeFormat(htmlLang, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC'
      }).format(LAST_UPDATED_UTC);
    } catch {
      return '2026-12-08';
    }
  }

  function applyLocale(code) {
    const normalized = i18n.normalizeLocale(code) || 'zh-TW';
    const meta = i18n.getMeta(normalized);
    const bundle = getBundle(normalized);
    currentLocale = normalized;

    try {
      localStorage.setItem('bas_site_lang', normalized);
    } catch {
      /* Ignore storage access errors */
    }

    document.documentElement.lang = meta.htmlLang;
    document.title = bundle.pageTitle;

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && bundle.metaDescription) {
      metaDesc.setAttribute('content', bundle.metaDescription);
    }

    const localizedDate = formatLocalizedDate(meta.htmlLang);

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (bundle[key] !== undefined) {
        const value = key === 'metaUpdated'
          ? bundle[key].replace('2026-12-08', localizedDate)
          : bundle[key];
        el.textContent = value;
      }
    });

    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      if (bundle[key] !== undefined) el.innerHTML = bundle[key];
    });

    const langLabel = document.getElementById('langLabel');
    if (langLabel) langLabel.textContent = meta.shortLabel;

    document.querySelectorAll('#langDropdown .lang-option').forEach((btn) => {
      const active = btn.getAttribute('data-locale') === normalized;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    const svgSuffix = normalized === 'zh-TW'
      ? ''
      : (normalized === 'ja' || normalized === 'es' ? `.${normalized}` : '.en');
    document.querySelectorAll('img[data-visual-id]').forEach((img) => {
      const id = img.getAttribute('data-visual-id');
      img.setAttribute('src', `./site/images/${id}${svgSuffix}.svg?v=20261208-2`);
    });
  }

  function bindEvents() {
    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
      themeToggle.addEventListener('click', () => {
        applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
      });
    }

    const langToggle = document.getElementById('langToggle');
    const langMenu = document.getElementById('langMenu');
    if (langToggle && langMenu) {
      langToggle.addEventListener('click', (event) => {
        event.stopPropagation();
        if (langMenu.classList.contains('open')) {
          closeLangMenu();
        } else {
          openLangMenu();
        }
      });
      document.addEventListener('click', (event) => {
        if (!langMenu.contains(event.target)) closeLangMenu();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeLangMenu();
      });
    }
  }

  buildLangMenu();
  bindEvents();
  applyTheme(currentTheme);
  applyLocale(currentLocale);
})();
