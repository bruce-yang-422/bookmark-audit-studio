(() => {
  const i18n = window.BAS_I18N;
  if (!i18n) return;

  const MOCK_BASE = [
    {
      id: 1,
      title: 'MDN Web Docs — IndexedDB API',
      url: 'https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API',
      status: 'VALID',
      pillClass: 'valid',
      http: '200 OK · 142ms',
      catKey: 'dev'
    },
    {
      id: 2,
      title: 'Arco Design Vue — Table',
      url: 'https://arco.design/vue/component/table',
      status: 'VALID',
      pillClass: 'valid',
      http: '200 OK · 218ms',
      catKey: 'design'
    },
    {
      id: 3,
      title: 'Old CSS Grid Cheatsheet (2019)',
      url: 'https://legacy-css-tricks-mirror.example/grid-guide',
      status: 'DEAD_404',
      pillClass: 'dead',
      http: '404 Not Found',
      catKey: 'design'
    },
    {
      id: 4,
      title: 'AI Paper Notes — Prompt Engineering Hub',
      url: 'https://prompt-hub-archive.example/patterns',
      status: 'SOFT_404_PARKED',
      pillClass: 'dead',
      http: '200 OK (Parked)',
      catKey: 'ai'
    },
    {
      id: 5,
      title: 'Anthropic Claude API Documentation',
      url: 'https://docs.anthropic.com/en/api/getting-started',
      status: 'BLOCKED_WAF',
      pillClass: 'waf',
      http: '403 · Tab Render',
      catKey: 'ai'
    },
    {
      id: 6,
      title: 'Chrome Extensions Manifest V3 Migration',
      url: 'https://developer.chrome.com/docs/extensions/develop/migrate',
      status: 'VALID',
      pillClass: 'valid',
      http: '200 OK · 164ms',
      catKey: 'dev'
    }
  ];

  const CATEGORY_KEYS = {
    dev: 'catDev',
    design: 'catDesign',
    ai: 'catAi'
  };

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

  let previewMode = 'dashboard';
  let mockFilter = 'ALL';
  let mockCategory = null;
  let mockQuery = '';
  let selectedBookmarkId = 1;
  let wafResolved = false;
  let popupExtraTagAdded = false;
  let scanTimer = null;

  function getBundle(code = currentLocale) {
    return i18n.locales[code] || i18n.locales['zh-TW'] || i18n.locales.en;
  }

  function getCategoryLabel(catKey, bundle) {
    const key = CATEGORY_KEYS[catKey];
    return (key && bundle[key]) || catKey;
  }

  /* ---------- Theme ---------- */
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

  /* ---------- Preview Mode Switch (Dashboard vs Quick Popup) ---------- */
  function setPreviewMode(mode) {
    previewMode = mode;
    const dash = document.getElementById('previewDashboard');
    const popup = document.getElementById('previewPopup');
    const urlText = document.getElementById('chromeUrlText');

    if (dash) dash.classList.toggle('hidden', mode !== 'dashboard');
    if (popup) popup.classList.toggle('hidden', mode !== 'popup');
    if (urlText) {
      urlText.textContent = mode === 'popup'
        ? 'https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API  [popup.html · 380px]'
        : 'chrome-extension://bookmark-audit-studio/dashboard.html';
    }

    document.querySelectorAll('[data-preview-mode]').forEach((btn) => {
      const active = btn.getAttribute('data-preview-mode') === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  /* ---------- Language Selector UI ---------- */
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
        const code = btn.getAttribute('data-locale');
        applyLocale(code);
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

  /* ---------- Popup Preview Helpers ---------- */
  function renderPopupPreview(bundle) {
    const firstItem = bundle.mockItems && bundle.mockItems[1];
    const folderEl = document.getElementById('popupFolderVal');
    const catEl = document.getElementById('popupCatVal');
    if (folderEl && firstItem) folderEl.textContent = firstItem.folder;
    if (catEl) catEl.textContent = getCategoryLabel('dev', bundle);

    const container = document.getElementById('popupTagsContainer');
    if (container && firstItem) {
      const baseTags = firstItem.tags.slice(0, 2);
      const extraTag = popupExtraTagAdded ? (firstItem.tags[2] || 'Offline Storage') : null;
      const tagsHtml = [...baseTags, ...(extraTag ? [extraTag] : [])]
        .map((t) => `<span class="tag-mini">#${t}</span>`)
        .join('');
      const btnHtml = popupExtraTagAdded
        ? ''
        : `<button type="button" class="chip-btn" id="popupAutoTagBtn">${bundle.popupBtnAutoTag}</button>`;
      container.innerHTML = tagsHtml + btnHtml;

      const autoTagBtn = document.getElementById('popupAutoTagBtn');
      if (autoTagBtn) {
        autoTagBtn.addEventListener('click', () => {
          popupExtraTagAdded = true;
          renderPopupPreview(getBundle());
          const toast = document.getElementById('popupToast');
          if (toast) toast.textContent = getBundle().popupToastTagged;
        });
      }
    }
  }

  /* ---------- Apply Locale ---------- */
  function applyLocale(code) {
    const normalized = i18n.normalizeLocale(code) || 'zh-TW';
    const meta = i18n.getMeta(normalized);
    const bundle = getBundle(normalized);
    // Keys not yet translated in a locale fall back to English instead of keeping stale text.
    const fallback = i18n.locales.en || {};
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

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const value = bundle[key] !== undefined ? bundle[key] : fallback[key];
      if (value !== undefined) el.textContent = value;
    });

    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      const value = bundle[key] !== undefined ? bundle[key] : fallback[key];
      if (value !== undefined) el.innerHTML = value;
    });

    const langToggle = document.getElementById('langToggle');
    if (langToggle && bundle.langAriaLabel) {
      langToggle.setAttribute('aria-label', bundle.langAriaLabel);
    }

    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle && bundle.themeAriaLabel) {
      themeToggle.setAttribute('aria-label', bundle.themeAriaLabel);
    }

    const langLabel = document.getElementById('langLabel');
    if (langLabel) langLabel.textContent = meta.shortLabel;

    document.querySelectorAll('#langDropdown .lang-option').forEach((btn) => {
      const active = btn.getAttribute('data-locale') === normalized;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    const searchInput = document.getElementById('mockSearchInput');
    if (searchInput) searchInput.placeholder = bundle.searchPlaceholder;

    const bannerImg = document.getElementById('workflowBannerImg');
    if (bannerImg) bannerImg.src = meta.banner;

    const svgSuffix = normalized === 'zh-TW'
      ? ''
      : (normalized === 'ja' || normalized === 'es' ? `.${normalized}` : '.en');
    document.querySelectorAll('img[data-visual-id]').forEach((img) => {
      const id = img.getAttribute('data-visual-id');
      img.setAttribute('src', `./site/images/${id}${svgSuffix}.svg?v=20261208-2`);
    });

    const scanBanner = document.getElementById('scanBanner');
    const scanText = document.getElementById('scanStatusText');
    if (scanBanner && scanBanner.classList.contains('visible') && scanText) {
      scanText.textContent = scanTimer ? bundle.scanRunning : bundle.scanDone;
    }

    renderPopupPreview(bundle);
    renderMockTable();
  }

  /* ---------- Interactive Workspace Mockup ---------- */
  function getLocalizedBookmark(base, bundle) {
    const item = (bundle.mockItems && bundle.mockItems[base.id]) || {};
    const isResolvedWaf = base.id === 5 && wafResolved;
    return {
      ...base,
      categoryLabel: getCategoryLabel(base.catKey, bundle),
      statusLabel: item.statusLabel || base.status,
      http: isResolvedWaf ? '200 OK (Tab Render)' : base.http,
      folder: item.folder || '',
      tags: item.tags || [],
      action: (isResolvedWaf && item.actionResolved) ? item.actionResolved : (item.action || ''),
      summary: item.summary || ''
    };
  }

  function getFilteredBookmarks(bundle) {
    return MOCK_BASE
      .map((base) => getLocalizedBookmark(base, bundle))
      .filter((bm) => {
        if (mockCategory && bm.catKey !== mockCategory) return false;
        if (mockFilter === 'VALID' && bm.status !== 'VALID') return false;
        if (mockFilter === 'DEAD' && !['DEAD_404', 'SOFT_404_PARKED'].includes(bm.status)) return false;
        if (mockFilter === 'ISSUE' && bm.status === 'VALID') return false;
        if (mockFilter === 'WAF' && bm.status !== 'BLOCKED_WAF') return false;
        if (mockQuery) {
          const q = mockQuery.toLowerCase();
          const haystack = `${bm.title} ${bm.url} ${bm.categoryLabel} ${bm.tags.join(' ')} ${bm.statusLabel}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });
  }

  function renderDrawer(bm) {
    if (!bm) return;
    document.getElementById('drawerTitle').textContent = bm.title;
    document.getElementById('drawerHttp').textContent = bm.http;
    document.getElementById('drawerFolder').textContent = bm.folder;
    document.getElementById('drawerAction').textContent = bm.action;
    document.getElementById('drawerSummary').textContent = bm.summary;
    document.getElementById('drawerStatusBadge').innerHTML = `<span class="status-pill ${bm.pillClass}">${bm.statusLabel}</span>`;
    document.getElementById('drawerTags').innerHTML = bm.tags.map((tag) => `<span class="tag-mini">#${tag}</span>`).join('');
  }

  function renderMockTable() {
    const tbody = document.getElementById('mockTableBody');
    if (!tbody) return;
    const bundle = getBundle();
    const list = getFilteredBookmarks(bundle);

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:var(--muted);padding:24px;">${bundle.emptyTable}</td></tr>`;
      return;
    }

    if (!list.some((bm) => bm.id === selectedBookmarkId)) {
      selectedBookmarkId = list[0].id;
    }

    tbody.innerHTML = list.map((bm) => `
      <tr class="${bm.id === selectedBookmarkId ? 'selected' : ''}" data-bm-id="${bm.id}" tabindex="0">
        <td>
          <span class="bm-title">${bm.title}</span>
          <span class="bm-url">${bm.url}</span>
        </td>
        <td><span class="status-pill ${bm.pillClass}">${bm.statusLabel}</span></td>
        <td>
          <span class="tag-mini">${bm.categoryLabel}</span>
          ${bm.tags[0] ? `<span class="tag-mini">${bm.tags[0]}</span>` : ''}
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('tr[data-bm-id]').forEach((row) => {
      const selectRow = () => {
        selectedBookmarkId = Number(row.getAttribute('data-bm-id'));
        renderMockTable();
      };
      row.addEventListener('click', selectRow);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectRow();
        }
      });
    });

    const selected = list.find((bm) => bm.id === selectedBookmarkId) || list[0];
    renderDrawer(selected);
  }

  function setMockFilter(filter, category = null) {
    mockFilter = filter;
    mockCategory = category;

    document.querySelectorAll('.mock-filters .chip-btn').forEach((btn) => {
      btn.classList.toggle('active', !category && btn.getAttribute('data-mock-filter') === filter);
    });
    document.querySelectorAll('.app-sidebar .side-item').forEach((btn) => {
      const f = btn.getAttribute('data-mock-filter');
      const c = btn.getAttribute('data-mock-cat');
      btn.classList.toggle('active', category ? c === category : f === filter);
    });

    renderMockTable();
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    document.querySelectorAll('[data-preview-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setPreviewMode(btn.getAttribute('data-preview-mode')));
    });

    const popupOpenDashBtn = document.getElementById('popupOpenDashBtn');
    if (popupOpenDashBtn) {
      popupOpenDashBtn.addEventListener('click', () => {
        selectedBookmarkId = 1;
        setMockFilter('ALL', null);
        setPreviewMode('dashboard');
      });
    }

    const popupSaveCheckBtn = document.getElementById('popupSaveCheckBtn');
    if (popupSaveCheckBtn) {
      popupSaveCheckBtn.addEventListener('click', () => {
        const toast = document.getElementById('popupToast');
        if (toast) toast.textContent = getBundle().popupToastSaved;
      });
    }

    document.querySelectorAll('[data-mock-filter]').forEach((btn) => {
      btn.addEventListener('click', () => setMockFilter(btn.getAttribute('data-mock-filter'), null));
    });

    document.querySelectorAll('[data-mock-cat]').forEach((btn) => {
      btn.addEventListener('click', () => setMockFilter('ALL', btn.getAttribute('data-mock-cat')));
    });

    const searchInput = document.getElementById('mockSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (event) => {
        mockQuery = event.target.value.trim();
        renderMockTable();
      });
    }

    const simBtn = document.getElementById('simulateScanBtn');
    if (simBtn) {
      simBtn.addEventListener('click', () => {
        const banner = document.getElementById('scanBanner');
        const fill = document.getElementById('scanBarFill');
        const pctEl = document.getElementById('scanPercent');
        const textEl = document.getElementById('scanStatusText');
        const bundle = getBundle();

        if (scanTimer) clearInterval(scanTimer);
        banner.classList.add('visible');
        textEl.textContent = bundle.scanRunning;
        let progress = 0;
        fill.style.width = '0%';
        pctEl.textContent = '0%';

        scanTimer = setInterval(() => {
          progress = Math.min(100, progress + Math.floor(Math.random() * 18 + 12));
          fill.style.width = `${progress}%`;
          pctEl.textContent = `${progress}%`;
          if (progress >= 100) {
            clearInterval(scanTimer);
            scanTimer = null;
            wafResolved = true;
            textEl.textContent = getBundle().scanDone;
            renderMockTable();
          }
        }, 210);
      });
    }

    document.querySelectorAll('[data-state-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-state-filter');
        document.querySelectorAll('[data-state-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('#stateGrid .state-card').forEach((card) => {
          const match = val === 'all' || card.getAttribute('data-validity') === val;
          card.classList.toggle('dimmed', !match);
        });
      });
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.tab-panel').forEach((panel) => {
          panel.classList.toggle('active', panel.id === target);
        });
      });
    });

    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-copy-target');
        const text = document.getElementById(targetId)?.innerText || '';
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = getBundle().btnCopied;
          setTimeout(() => {
            btn.textContent = getBundle().btnCopy;
          }, 1800);
        } catch {
          /* Clipboard unavailable in restricted context */
        }
      });
    });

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

    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const navLinks = document.getElementById('navLinks');
    if (mobileMenuBtn && navLinks) {
      mobileMenuBtn.addEventListener('click', () => {
        const isOpen = navLinks.classList.toggle('open');
        mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
      });
      navLinks.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => {
          navLinks.classList.remove('open');
          mobileMenuBtn.setAttribute('aria-expanded', 'false');
        });
      });
    }
  }

  buildLangMenu();
  bindEvents();
  applyTheme(currentTheme);
  setPreviewMode(previewMode);
  applyLocale(currentLocale);
})();
