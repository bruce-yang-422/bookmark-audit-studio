export const locales = {
  'zh-TW': ['繁體中文', '全部書籤', '檢測任務中心', '分類標籤管理', '資料夾與同步', '失效清理區', '系統設定', '讀取瀏覽器書籤', '匯入 HTML', '匯出／匯入報表', '語言', '淺色', '深色', '跟隨系統'],
  en: ['English', 'All bookmarks', 'Link checks', 'Categories and tags', 'Folders and sync', 'Broken links', 'Settings', 'Read browser bookmarks', 'Import HTML', 'Export / import reports', 'Language', 'Light', 'Dark', 'System'],
  id: ['Bahasa Indonesia', 'Semua markah', 'Pemeriksaan tautan', 'Kategori dan tag', 'Folder dan sinkronisasi', 'Tautan rusak', 'Pengaturan', 'Baca markah browser', 'Impor HTML', 'Ekspor / impor laporan', 'Bahasa', 'Terang', 'Gelap', 'Ikuti sistem'],
  vi: ['Tiếng Việt', 'Tất cả dấu trang', 'Kiểm tra liên kết', 'Danh mục và thẻ', 'Thư mục và đồng bộ', 'Liên kết hỏng', 'Cài đặt', 'Đọc dấu trang trình duyệt', 'Nhập HTML', 'Xuất / nhập báo cáo', 'Ngôn ngữ', 'Sáng', 'Tối', 'Theo hệ thống'],
  th: ['ภาษาไทย', 'บุ๊กมาร์กทั้งหมด', 'ตรวจสอบลิงก์', 'หมวดหมู่และแท็ก', 'โฟลเดอร์และการซิงค์', 'ลิงก์เสีย', 'การตั้งค่า', 'อ่านบุ๊กมาร์กจากเบราว์เซอร์', 'นำเข้า HTML', 'ส่งออก / นำเข้ารายงาน', 'ภาษา', 'สว่าง', 'มืด', 'ตามระบบ'],
  ja: ['日本語', 'すべてのブックマーク', 'リンクチェック', 'カテゴリとタグ', 'フォルダーと同期', 'リンク切れ', '設定', 'ブラウザーのブックマークを読み込む', 'HTML をインポート', 'レポートの入出力', '言語', 'ライト', 'ダーク', 'システム設定に従う'],
  ko: ['한국어', '모든 북마크', '링크 검사', '카테고리 및 태그', '폴더 및 동기화', '끊어진 링크', '설정', '브라우저 북마크 불러오기', 'HTML 가져오기', '보고서 내보내기 / 가져오기', '언어', '라이트', '다크', '시스템 설정 따르기'],
  'zh-CN': ['简体中文', '全部书签', '链接检测', '分类与标签', '文件夹与同步', '失效链接', '设置', '读取浏览器书签', '导入 HTML', '导出／导入报告', '语言', '浅色', '深色', '跟随系统'],
  de: ['Deutsch', 'Alle Lesezeichen', 'Linkprüfung', 'Kategorien und Schlagwörter', 'Ordner und Synchronisierung', 'Defekte Links', 'Einstellungen', 'Browser-Lesezeichen einlesen', 'HTML importieren', 'Berichte exportieren / importieren', 'Sprache', 'Hell', 'Dunkel', 'Systemeinstellung'],
  fr: ['Français', 'Tous les favoris', 'Vérification des liens', 'Catégories et étiquettes', 'Dossiers et synchronisation', 'Liens rompus', 'Paramètres', 'Lire les favoris du navigateur', 'Importer du HTML', 'Exporter / importer des rapports', 'Langue', 'Clair', 'Sombre', 'Réglage système'],
  es: ['Español', 'Todos los marcadores', 'Comprobación de enlaces', 'Categorías y etiquetas', 'Carpetas y sincronización', 'Enlaces rotos', 'Configuración', 'Leer marcadores del navegador', 'Importar HTML', 'Exportar / importar informes', 'Idioma', 'Claro', 'Oscuro', 'Según el sistema'],
  'pt-BR': ['Português (Brasil)', 'Todos os favoritos', 'Verificação de links', 'Categorias e etiquetas', 'Pastas e sincronização', 'Links quebrados', 'Configurações', 'Ler favoritos do navegador', 'Importar HTML', 'Exportar / importar relatórios', 'Idioma', 'Claro', 'Escuro', 'Seguir o sistema'],
  'pt-PT': ['Português (Portugal)', 'Todos os marcadores', 'Verificação de ligações', 'Categorias e etiquetas', 'Pastas e sincronização', 'Ligações quebradas', 'Definições', 'Ler marcadores do navegador', 'Importar HTML', 'Exportar / importar relatórios', 'Idioma', 'Claro', 'Escuro', 'Seguir o sistema'],
};

const views = ['all', 'tasks', 'categories', 'folders', 'cleanup', 'settings'];
export const themes = ['light', 'dark', 'auto'];
export const themeIcons = ['sun', 'moon', 'system'];
const storedLocale = localStorage.getItem('interfaceLocale');
export const locale = Object.hasOwn(locales, storedLocale) ? storedLocale : 'zh-TW';
export const phrases = locales[locale];
export const t = (text, values) => translate(locale, text, values);
const managementTitles = {
  'zh-TW': ['自動分類規則', '標籤管理'],
  en: ['Categories', 'Tags'],
  id: ['Kategori', 'Tag'],
  vi: ['Danh mục', 'Thẻ'],
  th: ['หมวดหมู่', 'แท็ก'],
  ja: ['カテゴリ管理', 'タグ管理'],
  ko: ['카테고리 관리', '태그 관리'],
  'zh-CN': ['分类管理', '标签管理'],
  de: ['Kategorien', 'Schlagwörter'],
  fr: ['Catégories', 'Étiquettes'],
  es: ['Categorías', 'Etiquetas'],
  'pt-BR': ['Categorias', 'Etiquetas'],
  'pt-PT': ['Categorias', 'Etiquetas'],
};
export const viewTitle = (view) => view === 'home' ? t('首頁')
  : view === 'categories' ? managementTitles[locale][0]
  : view === 'tags' ? managementTitles[locale][1]
    : view === 'folders' && locale === 'zh-TW' ? '分類資料夾' : phrases[views.indexOf(view) + 1];

export function initializePreferences() {
  translateStaticInterface(locale, document.body);
  initializeSidebarResize();
  document.documentElement.lang = locale;
  for (const item of document.querySelectorAll('.nav-item')) {
    if (item.dataset.view === 'organize') continue;
    item.querySelector('.nav-label').textContent = item.dataset.view === 'review'
      ? t('待檢查')
      : viewTitle(item.dataset.view);
  }
  document.getElementById('pageTitle').textContent = viewTitle('home');
  const select = document.getElementById('interfaceLocale');
  select.replaceChildren(...Object.entries(locales).map(([code, labels]) => new Option(labels[0], code)));
  select.value = locale;
  select.setAttribute('aria-label', phrases[10]);
  select.addEventListener('change', () => {
    localStorage.setItem('interfaceLocale', select.value);
    location.reload();
  });

  const system = matchMedia('(prefers-color-scheme: dark)');
  const button = document.getElementById('themeToggle');
  const icon = button.querySelector('use');
  const saved = localStorage.getItem('interfaceTheme');
  let choice = themes.includes(saved) ? saved : 'auto';
  function applyTheme() {
    document.documentElement.dataset.theme = choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice;
    document.body.toggleAttribute('arco-theme', document.documentElement.dataset.theme === 'dark');
    if (document.documentElement.dataset.theme === 'dark') document.body.setAttribute('arco-theme', 'dark');
    const index = themes.indexOf(choice);
    const nextIndex = (index + 1) % themes.length;
    button.dataset.themeChoice = choice;
    button.title = `${phrases[index + 11]} → ${phrases[nextIndex + 11]}`;
    button.setAttribute('aria-label', button.title);
    icon.setAttribute('href', `icons/interface.svg#${themeIcons[index]}`);
  }
  button.addEventListener('click', () => {
    choice = themes[(themes.indexOf(choice) + 1) % themes.length];
    localStorage.setItem('interfaceTheme', choice);
    applyTheme();
  });
  system.addEventListener('change', applyTheme);
  window.addEventListener('storage', (event) => {
    if (event.key === 'interfaceTheme') {
      choice = themes.includes(event.newValue) ? event.newValue : 'auto';
      applyTheme();
    }
    if (event.key === 'interfaceLocale' && event.newValue !== locale) location.reload();
  });
  applyTheme();
}

function initializeSidebarResize() {
  const separator = document.getElementById('sidebarResize');
  const sidebar = document.getElementById('workspaceSidebar');
  const storageKey = 'workspaceSidebarWidth';
  const limits = [240, 540];
  let drag;
  function setWidth(width, save = false) {
    const value = Math.round(Math.max(limits[0], Math.min(limits[1], width)));
    document.documentElement.style.setProperty('--sidebar-width', value + 'px');
    separator.setAttribute('aria-valuenow', String(value));
    if (save) localStorage.setItem(storageKey, String(value));
  }
  const saved = Number(localStorage.getItem(storageKey));
  if (saved >= limits[0] && saved <= limits[1]) setWidth(saved);
  const reportWidth = () => separator.setAttribute('aria-valuenow', String(Math.round(sidebar.getBoundingClientRect().width)));
  reportWidth();
  window.addEventListener('resize', reportWidth);
  separator.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    separator.setPointerCapture(event.pointerId);
    drag = { start: event.clientX, width: sidebar.getBoundingClientRect().width };
    separator.setAttribute('data-dragging', '');
  });
  separator.addEventListener('pointermove', (event) => {
    if (drag) setWidth(drag.width + event.clientX - drag.start, true);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    separator.addEventListener(name, () => {
      drag = null;
      separator.removeAttribute('data-dragging');
    });
  }
  separator.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const width = sidebar.getBoundingClientRect().width;
    const step = event.shiftKey ? 40 : 16;
    setWidth(event.key === 'Home' ? limits[0] : event.key === 'End' ? limits[1]
      : width + (event.key === 'ArrowRight' ? step : -step), true);
  });
}
import { translate, translateStaticInterface } from './ui-messages.js';

