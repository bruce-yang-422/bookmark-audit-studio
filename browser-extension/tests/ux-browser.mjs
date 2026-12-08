import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { auditVisibleContrast } from './contrast-audit.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the path to Chrome or Edge as the first argument');
const profile = await mkdtemp(join(tmpdir(), 'bookmark-audit-ux-'));
const extension = fileURLToPath(new URL('../dist/', import.meta.url));
const browser = spawn(executable, [
  ...(process.argv.includes('--toolbar') ? ['--window-position=-2000,-2000'] : ['--headless=new']),
  '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, `--disable-extensions-except=${extension}`,
  `--load-extension=${extension}`, 'about:blank',
], { stdio: 'ignore', windowsHide: true });

async function until(check, description) {
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      const result = await check();
      if (result) return result;
    } catch {
      // Wait for browser startup or a pending render.
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

let socket;
try {
  const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0], 'DevTools');
  const base = `http://127.0.0.1:${port}`;
  const worker = await until(async () => (await (await fetch(`${base}/json/list`)).json())
    .find((target) => target.type === 'service_worker' && target.url.endsWith('/background/service-worker.js')), 'extension service worker');
  const dashboard = new URL('/dashboard.html', worker.url);
  const page = await (await fetch(`${base}/json/new?${dashboard.href}`, { method: 'PUT' })).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let requestId = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    const handle = pending.get(reply.id);
    if (!handle) return;
    pending.delete(reply.id);
    clearTimeout(handle.timeout);
    if (reply.error) handle.reject(new Error(reply.error.message));
    else handle.resolve(reply.result);
  });
  function command(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out: ${method}`));
      }, 8000);
      pending.set(id, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(result.description || exceptionDetails.text);
    return result.value;
  }

  if (process.argv.includes('--popup')) {
    const popup = new URL('/popup.html', worker.url);
    const fixtureUrl = base + '/json/version#github';
    const suggestedId = await evaluate(`(async () => {
      const [tree] = await chrome.bookmarks.getTree();
      const parent = await chrome.bookmarks.create({parentId:tree.children[0].id,title:'A long parent folder for the popup fixture'});
      return (await chrome.bookmarks.create({parentId:parent.id,title:'開發技術'})).id;
    })()`);
    const active = await evaluate(`chrome.tabs.create({url:${JSON.stringify(fixtureUrl)}, active:true}).then(tab => tab.id)`);
    await until(() => evaluate(`chrome.tabs.get(${active}).then(tab => tab.status === 'complete')`), 'active popup fixture');
    assert.equal(await evaluate("chrome.action.getPopup({})"), popup.href);
    if (process.argv.includes('--toolbar')) {
      await evaluate(`void chrome.tabs.get(${active}).then(async ({windowId}) => {
        await chrome.windows.update(windowId, {focused:true});
        await chrome.action.openPopup({windowId});
      }).catch(error => { globalThis.toolbarPopupError = error.message; })`);
      await until(() => evaluate(`chrome.runtime.getContexts({contextTypes:['POPUP']}).then(
        contexts => contexts.some(({documentUrl}) => documentUrl === ${JSON.stringify(popup.href)}))`), 'toolbar popup context')
        .catch(async (failure) => { throw new Error(await evaluate('globalThis.toolbarPopupError') || failure.message); });
      await until(() => evaluate("chrome.extension.getViews({type:'popup'}).some(view => view.document.querySelector('.popup-save'))"), 'rendered toolbar popup');
      console.log('Toolbar action opened the actual extension popup and rendered the quick-save form');
    }
    await command('Page.navigate', { url: popup.href });
    await until(() => evaluate("!!document.querySelector('.popup-save')"), 'popup form')
      .catch(async (failure) => { throw new Error(`${failure.message}: ${await evaluate('document.body.innerText')}`); });
    assert.ok(await evaluate("document.querySelector('.popup-field input').value"));
    assert.equal(await evaluate(`(() => {
      const size = document.querySelector('.popup-shell').getBoundingClientRect();
      const form = document.querySelector('.popup-form');
      return size.width === 380 && size.height <= 600 && form.scrollHeight === form.clientHeight;
    })()`), true);
    assert.match(await evaluate("document.querySelector('.popup-folder-suggestion').textContent"), /開發技術/);
    await evaluate("document.querySelector('#popupFolder').click()");
    await until(() => evaluate("Array.from(document.querySelectorAll('.popup-folder-option')).some(item => item.querySelector('.popup-folder-name').textContent === '開發技術' && item.querySelector('.popup-folder-path').textContent.includes('long parent'))"), 'two-line nested folder option');
    assert.deepEqual(await evaluate(`(() => {
      const style = getComputedStyle(document.querySelector('.popup-folder-option .popup-folder-name'));
      return [style.fontFamily.includes('Microsoft JhengHei'), style.fontWeight];
    })()`), [true, '400']);
    await evaluate("document.querySelector('.popup-folder-suggestion').click()");
    assert.match(await evaluate("document.querySelector('.popup-current-path').textContent"), /long parent/);
    await evaluate("document.querySelector('.popup-save').click()");
    await until(() => evaluate("document.querySelector('.popup-badges .saved')?.textContent"), 'popup bookmark creation');
    const result = await evaluate(`(async () => {
      const url = ${JSON.stringify(fixtureUrl)};
      const send = (type, payload) => chrome.runtime.sendMessage({ type, payload });
      const initial = (await send('GET_POPUP_CONTEXT', { url })).data;
      const bookmark = initial.chromeBookmarks[0];
      if (bookmark.parentId !== ${JSON.stringify(suggestedId)}) throw new Error('Suggested folder was not selected');
      const destination = initial.folders.find((folder) => folder.id !== bookmark.parentId);
      const update = await send('SAVE_POPUP_BOOKMARK', {
        url, chromeBookmarkId: bookmark.id, title: 'Edited from popup', targetFolderId: destination.id,
        category: 'Workspace category', tags: [' one, two ', 'one'], notes: 'Popup note', runCheckAfterSave: true,
      });
      const moved = (await chrome.bookmarks.get(bookmark.id))[0];
      const duplicate = new URL(url);
      duplicate.searchParams.set('utm_source', 'test');
      await chrome.bookmarks.create({ parentId: bookmark.parentId, title: 'Other copy', url: duplicate.href });
      const duplicates = (await send('GET_POPUP_CONTEXT', { url })).data.chromeBookmarks.length;
      return {
        uid: update.data.record.record_uid, category: update.data.record.category, tags: update.data.record.tags,
        stableUid: update.data.record.record_uid === initial.workspaceRecord.record_uid, bookmarkId: bookmark.id,
        moved: moved.parentId === destination.id, duplicates, checking: update.data.checking,
      };
    })()`);
    assert.deepEqual({ ...result, uid: Boolean(result.uid), bookmarkId: Boolean(result.bookmarkId) }, {
      uid: true, category: 'Workspace category', tags: ['one', 'two'], stableUid: true, bookmarkId: true, moved: true, duplicates: 2, checking: true,
    });
    await until(() => evaluate(`chrome.runtime.sendMessage({type:'GET_POPUP_CONTEXT',
      payload:{url:${JSON.stringify(fixtureUrl)},chromeBookmarkId:${JSON.stringify(result.bookmarkId)}}})
      .then(reply => reply.data.workspaceRecord.checked_at)`), 'popup recheck result');
    const focusUrl = dashboard.href + '?focus=' + encodeURIComponent(result.uid);
    assert.equal(await evaluate(`chrome.runtime.sendMessage({type:'OPEN_DASHBOARD',payload:{focusRecordUid:${JSON.stringify(result.uid)}}}).then(reply => reply.ok)`), true);
    await until(() => evaluate(`chrome.tabs.query({}).then(tabs => tabs.some(tab => (tab.pendingUrl || tab.url) === ${JSON.stringify(focusUrl)}))`), 'workspace tab opened by popup');
    await command('Page.navigate', { url: focusUrl });
    await until(() => evaluate("!document.querySelector('#recordDrawer').classList.contains('hidden')"), 'focused drawer');
    assert.equal(await evaluate("document.querySelector('#edTitle').value"), 'Edited from popup');
    const deletion = await evaluate(`(async () => {
      const url = ${JSON.stringify(fixtureUrl)};
      const chromeBookmarkId = ${JSON.stringify(result.bookmarkId)};
      const remove = (removeBrowser) => chrome.runtime.sendMessage({type:'REMOVE_POPUP_BOOKMARK', payload:{url, chromeBookmarkId, removeBrowser}});
      const workspace = await remove(false);
      const remaining = await chrome.bookmarks.get(chromeBookmarkId);
      const browser = await remove(true);
      const context = await chrome.runtime.sendMessage({type:'GET_POPUP_CONTEXT',payload:{url}});
      return { workspace: workspace.ok, browser: browser.ok, kept: remaining.length, copies: context.data.chromeBookmarks.length };
    })()`);
    assert.deepEqual(deletion, { workspace: true, browser: true, kept: 1, copies: 1 });
    const syncResult = await evaluate(`(async () => {
      const response = await chrome.runtime.sendMessage({
        type: 'IMPORT_BROWSER_BOOKMARKS', payload: { mergeMode: 'sync' },
      });
      if (!response.ok) throw new Error(response.error);
      const { records, readCount, ignoredCount } = response.data;
      return {
        linked: records.filter(row => row.chrome_bookmark_id).length,
        readable: readCount - ignoredCount,
        idsMatch: records.length > 0 && records.every(row => /^BKM[2-9A-HJ-NP-Z]{6}$/.test(row.id)),
      };
    })()`);
    assert.equal(syncResult.linked, syncResult.readable);
    assert.equal(syncResult.idsMatch, true);
    await evaluate("localStorage.setItem('interfaceTheme', 'dark'); chrome.tabs.create({url:'about:blank', active:true})");
    await command('Page.navigate', { url: popup.href });
    await until(() => evaluate("document.querySelector('.popup-empty')?.textContent.includes('系統頁面')"), 'restricted popup');
    assert.equal(await evaluate("document.documentElement.dataset.theme"), 'dark');
    await evaluate(`{ const language = document.querySelector('#popupLanguage'); language.value = 'ko'; language.dispatchEvent(new Event('change')); }`);
    await until(() => evaluate("document.documentElement.lang === 'ko' && document.querySelector('.popup-empty').textContent.includes('시스템')"), 'popup Korean');
    assert.equal(await evaluate("document.querySelector('#popupLanguage').options.length"), 13);
    assert.equal(await evaluate("localStorage.getItem('interfaceLocale')"), 'ko');
    const popupLanguages = await evaluate(`(async () => {
      const select = document.querySelector('#popupLanguage');
      const rendered = [];
      for (const { value } of select.options) {
        select.value = value;
        select.dispatchEvent(new Event('change'));
        await Promise.resolve();
        await Promise.resolve();
        rendered.push([value, document.documentElement.lang, document.querySelector('.popup-empty p').textContent]);
      }
      return rendered;
    })()`);
    for (const [value, lang, message] of popupLanguages) {
      assert.equal(lang, value);
      if (value !== 'zh-TW') assert.notEqual(message, popupLanguages[0][2]);
    }
    const themeButton = await evaluate(`(() => {
      const bounds = document.querySelector('#popupTheme').getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    })()`);
    for (const [choice, icon] of [['auto', 'system'], ['light', 'sun'], ['dark', 'moon']]) {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...themeButton, button: 'left', clickCount: 1 });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...themeButton, button: 'left', clickCount: 1 });
      assert.equal(await evaluate("localStorage.getItem('interfaceTheme')"), choice);
      assert.equal(await evaluate("document.querySelector('#popupTheme use').getAttribute('href')"), `icons/interface.svg#${icon}`);
      if (choice !== 'auto') assert.equal(await evaluate("document.documentElement.dataset.theme"), choice);
    }
    console.log('Popup: quick save, editing, browser move, duplicate matching, scan queue, drawer focus, and restricted dark view');
  } else {
  await until(() => evaluate(`!document.querySelector('#workspaceImportActions').classList.contains('hidden')`), 'empty workspace');
  assert.deepEqual(await evaluate(`({
    home: document.querySelector('#view-home').classList.contains('active'),
    steps: document.querySelectorAll('[aria-labelledby=homeWorkflowTitle] ol > li').length,
    bi: document.querySelector('.kpi-strip').getBoundingClientRect().height > 0,
    tableHidden: document.querySelector('#bookmark-table').getBoundingClientRect().height === 0,
  })`), { home: true, steps: 5, bi: true, tableHidden: true });
  assert.deepEqual(await evaluate(`(async () => {
    const home = document.querySelector('#view-home');
    const [left, right] = home.querySelectorAll('.home-workflow');
    home.style.width = '850px';
    const sideBySide = left.offsetTop === right.offsetTop && left.offsetLeft < right.offsetLeft;
    home.style.width = '500px';
    const stacked = left.offsetLeft === right.offsetLeft && left.offsetTop < right.offsetTop;
    home.style.removeProperty('width');
    const details = home.querySelector('.home-prompt');
    details.open = true;
    const code = details.querySelector('pre > code');
    let copied;
    const writeText = navigator.clipboard.writeText;
    try {
      navigator.clipboard.writeText = async (value) => { copied = value; };
      document.querySelector('#homeCopyPrompt').click();
      return { sideBySide, stacked, copied: copied === code.textContent.trim() && copied.includes('DATA-BOOKMARK-ID') };
    } finally {
      navigator.clipboard.writeText = writeText;
      details.open = false;
    }
  })()`), { sideBySide: true, stacked: true, copied: true });
  const homeExport = await evaluate(`(async () => {
    const [tree] = await chrome.bookmarks.getTree();
    const folder = await chrome.bookmarks.create({parentId: tree.children[0].id, title:'Workflow export folder'});
    try {
      await chrome.bookmarks.create({parentId: folder.id, title:'Workflow export bookmark', url:'https://example.test/export'});
      const download = chrome.downloads.download;
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('No export requested')), 2000);
          chrome.downloads.download = async ({url, filename}) => {
            clearTimeout(timer);
            const html = await (await fetch(url)).text();
            resolve({filename, html});
            return 1;
          };
          document.querySelector('#homeExportBookmarks').click();
        });
      } finally {
        chrome.downloads.download = download;
      }
    } finally {
      await chrome.bookmarks.removeTree(folder.id);
    }
  })()`);
  assert.match(homeExport.filename, /^bookmarks_\d{4}_[1-9]\d?_[1-9]\d?\.html$/);
  assert.match(homeExport.html, /NETSCAPE-Bookmark-file-1.*<H3>Workflow export folder<\/H3>.*HREF="https:\/\/example\.test\/export" DATA-BOOKMARK-ID="BKM[2-9A-HJ-NP-Z]{6}">Workflow export bookmark/s);
  await evaluate("document.querySelector('#homeOpenBookmarkManager').click()");
  const manager = await until(() => evaluate(`chrome.tabs.query({}).then(tabs => tabs.find(tab => ['edge://favorites/', 'chrome://bookmarks/'].includes(tab.pendingUrl || tab.url))?.id)`), 'native bookmark manager');
  await evaluate(`chrome.tabs.remove(${manager})`);
  assert.equal(await evaluate(`(() => {
    document.querySelector('#homeGoExport').click();
    const visible = !document.querySelector('#exportModal').classList.contains('hidden');
    document.querySelector('#btnCloseExportModal').click();
    return visible;
  })()`), true);
  assert.equal(await evaluate(`(() => {
    document.querySelector('#homeGoImport').click();
    return document.querySelector('#view-tasks').classList.contains('active');
  })()`), true);
  await evaluate("document.querySelector('[data-view=home]').click()");
  assert.equal(await evaluate(`(() => {
    document.querySelector('#homeGoWriteback').click();
    return document.querySelector('#view-folders').classList.contains('active')
      && document.activeElement.id === 'browserWritebackTitle';
  })()`), true);
  await evaluate(`document.querySelector('[data-view=all]').click()`);
  console.log('UX-01: empty workspace and import choices visible');
  const imported = await evaluate(`(async () => {
    const folders = await chrome.runtime.sendMessage({type:'GET_CHROME_FOLDERS'});
    const parent = folders.data.folders[0].id;
    await chrome.bookmarks.create({parentId: parent, title:${JSON.stringify(process.argv.includes('--locale') ? 'UX isolated test 保留原名' : 'UX isolated test')}, url:'https://example.test/'});
    document.querySelector('#welcomeReadBookmarks').click();
    return true;
  })()`);
  assert.equal(imported, true);
  await until(() => evaluate(`document.querySelector('#importResultText').textContent.includes('共 1 筆')`), 'browser bookmark import');
  await until(() => evaluate(`document.querySelector('#bookmark-table').textContent.includes('UX isolated test')`), 'bookmark table row');
  console.log('UX-02 (browser source): imported actual test bookmark with next-step actions');
  await command('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1080, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.querySelector('.layout').getBoundingClientRect().width`), 1728);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.querySelector('.layout').getBoundingClientRect().width === document.body.clientWidth`), true);
  const centered = await evaluate(`(() => {
    const root = document.documentElement;
    const layout = document.querySelector('.layout');
    const previousOverflow = root.style.overflowY;
    root.style.overflowY = 'hidden';
    const withoutScrollbar = layout.getBoundingClientRect();
    root.style.overflowY = 'scroll';
    const withScrollbar = layout.getBoundingClientRect();
    root.style.overflowY = previousOverflow;
    return withoutScrollbar.left === withScrollbar.left && withoutScrollbar.width === withScrollbar.width;
  })()`);
  assert.equal(centered, true, 'scrollbar visibility must not shift the centered workspace');
  const width = await evaluate(`(() => {
    const separator = document.querySelector('#sidebarResize');
    const sidebar = document.querySelector('#workspaceSidebar');
    const before = sidebar.getBoundingClientRect().width;
    separator.dispatchEvent(new KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true }));
    const after = sidebar.getBoundingClientRect().width;
    return { wider:after > before, saved: localStorage.getItem('workspaceSidebarWidth') === String(after) };
  })()`);
  assert.deepEqual(width, { wider:true, saved:true });
  assert.ok(await evaluate(`document.querySelector('#sidebarCategoryTree [data-tree-folder]')?.textContent.trim()`));
  console.log('Sidebar: keyboard resizing persists and folder tree uses real browser folders');
  if (process.argv.includes('--locale')) {
    await evaluate("const lang = document.querySelector('#interfaceLocale'); lang.value = 'en'; lang.dispatchEvent(new Event('change'));");
    await until(() => evaluate(`document.documentElement.lang === 'en' && document.querySelector('#view-home').classList.contains('active') && document.querySelector('#homeWorkflowTitle').textContent.includes('Organize bookmarks')`), 'English interface reload');
    await evaluate(`document.querySelector('[data-view=all]').click()`);
    await until(() => evaluate(`document.querySelector('#bookmark-table').textContent.includes('UX isolated test')`), 'English bookmarks');
    const textBySelector = await evaluate(`Object.fromEntries([
      '#globalScan', '#quickStartButton', '#sourceSubtitle', '#kpiCheckedSub', '#kpiValidRate',
      '.kpi-label', '.scanner-head', '#sidebarActiveUrl', '#sideBtnStart', '#bookmark-table',
    ].map((selector) => [selector, document.querySelector(selector).textContent.trim()]))`);
    assert.match(textBySelector['#globalScan'], /Check bookmarks/);
    assert.match(textBySelector['#quickStartButton'], /Quick start/);
    assert.match(textBySelector['#sourceSubtitle'], /Source: Current browser bookmarks/);
    assert.match(textBySelector['#kpiCheckedSub'], /1 unchecked/);
    assert.match(textBySelector['#kpiValidRate'], /working/);
    assert.match(textBySelector['.kpi-label'], /Total bookmarks/);
    assert.match(textBySelector['.scanner-head'], /Background checks/);
    assert.match(textBySelector['#sidebarActiveUrl'], /Ready to check/);
    assert.match(textBySelector['#sideBtnStart'], /Start checking/);
    assert.match(textBySelector['#bookmark-table'], /Bookmark title.*Unchecked/s);
    assert.match(textBySelector['#bookmark-table'], /UX isolated test 保留原名/);
    for (const view of ['tasks', 'tags', 'folders', 'review', 'organize', 'settings']) {
      await evaluate('document.querySelector("[data-view=' + view + ']").click()');
      assert.doesNotMatch(await evaluate("document.querySelector('#pageTitle').textContent"), /\p{Script=Han}/u);
    }
    console.log('English locale: verified toolbar, KPI, scanner, table, view titles, and unchanged bookmark name');
    const expectedChecks = {
      id: 'Periksa markah', vi: 'Kiểm tra dấu trang', th: 'ตรวจสอบบุ๊กมาร์ก',
      ja: 'ブックマークをチェック', ko: '북마크 검사', 'zh-CN': '检测书签',
      de: 'Lesezeichen prüfen', fr: 'Vérifier les favoris', es: 'Comprobar marcadores',
      'pt-BR': 'Verificar favoritos', 'pt-PT': 'Verificar marcadores',
    };
    for (const [locale, text] of Object.entries(expectedChecks)) {
      await evaluate(`{ const select = document.querySelector('#interfaceLocale'); select.value = ${JSON.stringify(locale)}; select.dispatchEvent(new Event('change')); }`);
      await until(() => evaluate(`document.documentElement.lang === ${JSON.stringify(locale)} && document.querySelector('#view-home').classList.contains('active')`), locale + ' interface reload');
      await evaluate(`document.querySelector('[data-view=all]').click()`);
      await until(() => evaluate(`document.querySelector('#bookmark-table').textContent.includes('UX isolated test 保留原名')`), locale + ' bookmarks');
      assert.equal(await evaluate("document.querySelector('#globalScan').textContent.trim()"), text);
      assert.notEqual(await evaluate("document.querySelector('.kpi-label').textContent.trim()"), '總書籤數');
      assert.notEqual(await evaluate("document.querySelector('#filterStatus option').textContent.trim()"), '全部狀態');
      const table = await evaluate("document.querySelector('#bookmark-table').textContent");
      assert.doesNotMatch(table, /尚未檢測|開啟網站|書籤標題/);
      if (locale === 'ko') assert.match(table, /북마크 제목.*미검사.*사이트 열기/s);
      console.log(locale + ': toolbar, KPI, status filter, table, and original bookmark title verified');
    }
  } else if (process.argv.includes('--contrast')) {
    const failures = [];
    const toolbarHeights = await evaluate(`Array.from(document.querySelectorAll('.topbar-actions :is(button, label.btn, select)'), element => element.getBoundingClientRect().height)`);
    assert.deepEqual(toolbarHeights, Array(7).fill(40));
    console.log('Toolbar: all seven controls are 40 CSS pixels tall');
    await evaluate("const auditStyle = document.createElement('style'); auditStyle.textContent = '*, *::before, *::after { transition: none !important; animation: none !important }'; document.head.append(auditStyle)");
    for (const theme of ['light', 'dark']) {
      assert.equal(await evaluate(`(() => {
        const toggle = document.querySelector('#themeToggle');
        for (let step = 0; step < 3 && toggle.dataset.themeChoice !== '${theme}'; step++) toggle.click();
        return toggle.dataset.themeChoice;
      })()`), theme);
      for (const view of ['home', 'all', 'tasks', 'categories', 'tags', 'folders', 'review', 'organize', 'settings']) {
        if (view === 'categories') {
          await evaluate('document.querySelector("[data-view=folders]").click(); document.querySelector("#openClassificationRules").click()');
        } else await evaluate('document.querySelector("[data-view=' + view + ']").click()');
        await delay(80);
        const result = await evaluate('(' + auditVisibleContrast.toString() + ')()');
        failures.push(...result.map((item) => ({ theme, view, ...item })));
      }
      for (const [trigger, close] of [
        ['#topBtnOpenExport', 'document.querySelector("#btnCloseExportModal").click()'],
        ['#bookmark-table .cell-title', 'document.querySelector("#btnCloseDrawer").click()'],
      ]) {
        await evaluate('document.querySelector("[data-view=all]").click()');
        await evaluate('document.querySelector(' + JSON.stringify(trigger) + ').click()');
        await delay(80);
        const result = await evaluate('(' + auditVisibleContrast.toString() + ')()');
        failures.push(...result.map((item) => ({ theme, view: trigger, ...item })));
        await evaluate(close);
      }
    }
    if (failures.length) console.log(JSON.stringify(failures, null, 2));
    assert.equal(failures.length, 0, 'visible text contrast failures');
    console.log('AA contrast: checked nine views and two overlays in light and dark');
  } else {
  await evaluate(`document.querySelector('[data-view=folders]').click()`);
  await until(() => evaluate("!!document.querySelector('#view-folders.active .btn-fld-browse')"), 'folder cards');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.sidebar-tree')).display"), 'none');
  const folderPath = await evaluate(`document.querySelector('.btn-fld-browse').dataset.path`);
  await evaluate("document.querySelector('.btn-fld-browse').click()");
  assert.equal(await evaluate(`document.querySelector('#filterFolder').value`), folderPath);
  await evaluate(`document.querySelector('#btnClearFilters').click()`);
  await evaluate(`document.querySelector('[data-view=folders]').click(); document.querySelector('#openClassificationRules').click()`);
  await until(() => evaluate(`document.querySelectorAll('.category-tree-row').length > 1`), 'category tree rows');
  const pendingHierarchy = await evaluate(`(() => {
    const rows = document.querySelectorAll('.category-tree-row');
    rows[1].querySelector('[aria-label="降一層"]').click();
    return { unchanged: localStorage.getItem('bookmarkCategoryTree') === null };
  })()`);
  assert.equal(pendingHierarchy.unchanged, true);
  await evaluate(`[...document.querySelectorAll('#categoryTreeEditor button')].find((button) => button.textContent === '儲存分類結構').click()`);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('bookmarkCategoryTree')).filter((entry) => entry.parent).length`), 1);
  await evaluate(`[...document.querySelectorAll('#categoryTreeEditor button')].find((button) => button.textContent === '復原上次儲存').click()`);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('bookmarkCategoryTree')).every((entry) => entry.parent === null)`), true);
  console.log('Category tree: indent preview makes no write, save and undo persist the expected hierarchy');
  await evaluate(`document.querySelector('[data-view=all]').click()`);
  await evaluate(`document.querySelector('#topBtnBrowserImport').click()`);
  await until(() => evaluate(`document.querySelector('#importResultText').textContent.includes('新增 0 筆')`), 're-read without duplicates');
  assert.match(await evaluate(`document.querySelector('#importResultText').textContent`), /讀取 1 筆.*目前工作台共 1 筆/);
  console.log('Re-reading browser bookmarks reports read, added, and total counts without duplicates');

  await evaluate(`document.querySelector('#bookmark-table thead input[type=checkbox]').click()`);
  assert.match(await evaluate(`document.querySelector('#bulkCount').textContent`), /1/);
  await evaluate(`document.querySelector('#btnBulkExport').click()`);
  assert.equal(await evaluate(`document.querySelector('#expRecordScope').value`), 'selected');
  assert.equal(await evaluate(`document.querySelector('[data-export-format=json]').getClientRects().length > 0`), true);
  await evaluate(`document.querySelector('#btnCloseExportModal').click()`);
  await evaluate(`const search = document.querySelector('#filterSearch'); search.value = 'no matching bookmark'; search.dispatchEvent(new Event('input'));`);
  await until(() => evaluate(`document.querySelector('#bookmark-table').textContent.includes('沒有符合')`), 'filtered empty state');
  assert.equal(await evaluate(`document.querySelector('#bulkBar').classList.contains('hidden')`), true);
  console.log('UX-06 / UX-08 (partial): search and hidden stale selection cleared');
  await evaluate(`document.querySelector('#btnClearFilters').click(); document.querySelector('[data-view=review]').click()`);
  assert.match(await evaluate(`document.querySelector('#reviewGroups').textContent`), /全部待檢查.*1/);
  await evaluate(`document.querySelector('[data-view=organize]').click()`);
  assert.match(await evaluate(`document.querySelector('#reviewGroups').textContent`), /未放入分類資料夾（\d+）.*未加標籤（1）/);
  assert.equal(await evaluate(`document.querySelector('#badgeOrganize').textContent`), '1');
  console.log('UX-11 (partial): real review group count shown');

  await evaluate(`(async () => {
    const entries = Array.from({length: 127}, (_, index) =>
      '<DT><A HREF="https://example.test/' + index + '">Fixture ' + index + '</A>').join('');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>' + entries + '</DL><p>'], 'fixture.html'));
    const input = document.querySelector('#topFileInput');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  })()`);
  await until(() => evaluate(`document.querySelector('#importResultText').textContent.includes('128 筆')`), 'HTML import');
  await evaluate(`(() => {
    const size = document.querySelector('#pageSizeSelect');
    size.value = '25';
    size.dispatchEvent(new Event('change'));
  })()`);
  await evaluate(`document.querySelector('#bookmark-table thead input[type=checkbox]').click()`);
  assert.match(await evaluate(`document.querySelector('#bulkCount').textContent`), /25/);
  await evaluate(`document.querySelector('#btnSelectFiltered').click(); document.querySelector('#btnNextPage').click();`);
  assert.match(await evaluate(`document.querySelector('#bulkCount').textContent`), /128/);
  assert.equal(await evaluate(`document.querySelector('#bookmark-table thead input[type=checkbox]').checked`), true);
  await evaluate(`[...document.querySelectorAll('#bookmark-table thead button')].find((button) => button.textContent.includes('書籤標題')).click()`);
  assert.match(await evaluate(`document.querySelector('#bulkCount').textContent`), /128/);
  assert.equal(await evaluate(`document.querySelector('#bookmark-table thead input[type=checkbox]').checked`), true);
  console.log('UX-07: page selection is 25; explicit selection remains 128 after pagination and sorting');

  await evaluate(`document.querySelector('#bulkTags').value = 'UX 標籤, UX 標籤'; window.confirm = () => true; document.querySelector('#btnBulkTags').click()`);
  await until(() => evaluate(`document.querySelector('#bookmark-table').textContent.includes('#UX 標籤')`), 'bulk tag update');
  const tagged = await evaluate(`(async () => {
    const response = await chrome.runtime.sendMessage({type:'GET_DASHBOARD_STATE'});
    return response.data.records.filter((record) => record.tags.filter((tag) => tag === 'UX 標籤').length === 1).length;
  })()`);
  assert.equal(tagged, 128);
  console.log('UX-09 (partial): real batch tag updates and deduplication');
  await evaluate(`document.querySelector('[data-view=tags]').click()`);
  assert.match(await evaluate(`document.querySelector('#bookmarkTagList').textContent`), /UX 標籤.*128/);
  await evaluate(`(() => {
    const search = document.querySelector('#tagManagerSearch');
    search.value = 'no match';
    search.dispatchEvent(new Event('input'));
  })()`);
  assert.equal(await evaluate(`document.querySelector('#bookmarkTagList').textContent`), '找不到符合的標籤');
  await evaluate(`(() => {
    const search = document.querySelector('#tagManagerSearch');
    search.value = 'UX';
    search.dispatchEvent(new Event('input'));
    document.querySelector('#bookmarkTagList button').click();
  })()`);
  assert.equal(await evaluate(`document.querySelector('#filterTag').value`), 'tag:UX 標籤');
  console.log('Tag management: independent page, search, usage count and bookmark filter');

  await evaluate(`document.querySelector('#bookmark-table .bookmark-details-button').focus(); document.activeElement.click()`);
  assert.equal(await evaluate(`document.querySelector('#recordDrawer').classList.contains('hidden')`), false);
  assert.equal(await evaluate(`document.querySelector('#edOrigUrl').textContent === document.querySelector('#edUrl').value`), true);
  assert.match(await evaluate(`document.querySelector('#edHttpStatus').textContent`), /^HTTP \d+$/);
  assert.equal(await evaluate(`document.querySelector('#edSyncChrome').checked`), false);
  assert.equal(await evaluate(`document.querySelector('#btnDrawerSave').disabled`), true);
  await evaluate(`document.querySelector('#edTitle').value = 'unsaved'; document.querySelector('#edTitle').dispatchEvent(new Event('input', {bubbles:true}));`);
  assert.equal(await evaluate(`document.querySelector('#btnDrawerSave').disabled`), false);
  await evaluate(`document.querySelector('#btnCloseDrawer').click()`);
  assert.equal(await evaluate(`document.querySelector('#recordDrawer').classList.contains('hidden')`), true);
  assert.equal(await evaluate(`document.activeElement.classList.contains('bookmark-details-button')`), true);
  assert.equal(await evaluate(`document.querySelector('#bookmark-table').textContent.includes('unsaved')`), false);
  console.log('UX-10 (partial): dirty-state button, safe sync default and discard without write');

  const preview = await evaluate(`(async () => {
    const before = await chrome.bookmarks.getTree();
    const options = {targetParentId: before[0].children[0].id, filterMode:'all', actionMode:'copy_new'};
    const plan = await chrome.runtime.sendMessage({type:'SYNC_TO_CHROME_BOOKMARKS', payload:{...options, previewOnly:true}});
    const after = await chrome.bookmarks.getTree();
    await chrome.bookmarks.create({parentId:options.targetParentId, title:'External change'});
    const stale = await chrome.runtime.sendMessage({type:'SYNC_TO_CHROME_BOOKMARKS', payload:{...options, previewToken:plan.data.token}});
    return { count:plan.data.count, unchanged:JSON.stringify(before)===JSON.stringify(after), rejected:!stale.ok };
  })()`);
  assert.deepEqual(preview, { count: 128, unchanged: true, rejected: true });
  console.log('UX-15 (partial): preview makes no writes and rejects stale plan');

  const overwrite = await evaluate(`(async () => {
    const result = await chrome.runtime.sendMessage({type:'IMPORT_BOOKMARKS_HTML', payload:{html:'<p>not a bookmark export</p>', mergeMode:'replace'}});
    const state = await chrome.runtime.sendMessage({type:'GET_DASHBOARD_STATE'});
    return { rejected: !result.ok, remaining: state.data.records.length };
  })()`);
  assert.deepEqual(overwrite, { rejected: true, remaining: 128 });
  console.log('UX-03 (partial): malformed HTML cannot replace existing data');

  const folderInteraction = await evaluate(`(async () => {
    const [tree] = await chrome.bookmarks.getTree();
    const parentId = tree.children[0].id;
    const first = await chrome.bookmarks.create({parentId, title:'Keyboard folder A'});
    await chrome.bookmarks.create({parentId, title:'Keyboard folder B'});
    const second = await chrome.bookmarks.create({parentId, title:'Keyboard folder C'});
    document.querySelector('[data-view=folders]').click();
    document.querySelector('#btnRefreshFolders').click();
    return {first:first.id, second:second.id};
  })()`);
  const secondRow = `[data-folder-row="${folderInteraction.second}"]`;
  await until(() => evaluate(`!!document.querySelector('${secondRow}')`), 'folder keyboard fixture');
  await evaluate(`document.querySelector('${secondRow} .btn-fld-move').click()`);
  assert.equal(await evaluate(`(() => {
    const root = document.querySelector('.folder-picker-option[data-level="0"]');
    const child = document.querySelector('.folder-picker-option[data-level="1"]');
    return root.getBoundingClientRect().width > child.getBoundingClientRect().width
      && getComputedStyle(root).backgroundColor !== getComputedStyle(child).backgroundColor;
  })()`), true);
  await evaluate(`{ const search = document.querySelector('#folderPickerSearch'); search.value = 'Keyboard folder A'; search.dispatchEvent(new Event('input')); }`);
  assert.ok(await evaluate("document.querySelector('.folder-picker-label small').textContent"));
  await evaluate("document.querySelector('#folderPicker').close()");
  assert.equal(await evaluate(`(() => {
    const parent = document.querySelector('#chromeFolderTreeList [data-root]').getBoundingClientRect();
    const child = document.querySelector('${secondRow}').getBoundingClientRect();
    return child.left > parent.left && child.right < parent.right && child.width > 0;
  })()`), true, 'nested folder cards are visible and narrower');
  const reordered = await evaluate(`(() => {
    const row = document.querySelector('${secondRow}');
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowUp', bubbles:true}));
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowUp', bubbles:true}));
    const ids = [...document.querySelectorAll('[data-folder-row]')].map(item => item.dataset.folderRow);
    return ids.indexOf('${folderInteraction.second}') < ids.indexOf('${folderInteraction.first}')
      && document.activeElement.dataset.folderRow === '${folderInteraction.second}';
  })()`);
  assert.equal(reordered, true);
  assert.match(await evaluate("document.querySelector('#folderMovePreview').textContent"), /2/);
  const browserFolderOrder = `chrome.bookmarks.get(['${folderInteraction.first}', '${folderInteraction.second}'])
    .then(([first, last]) => first.index < last.index)`;
  assert.equal(await evaluate(browserFolderOrder), true);
  await evaluate("document.querySelector('#saveFolderMove').click()");
  await until(() => evaluate("!document.querySelector('#undoFolderMove').disabled"), 'saving all folder moves');
  assert.equal(await evaluate(browserFolderOrder), false);
  await evaluate("document.querySelector('#undoFolderMove').click()");
  await until(() => evaluate(browserFolderOrder), 'undo folder batch');
  console.log('Folder keyboard: two staged moves keep focus, save together, and undo together');

  const deletion = await evaluate(`(async () => {
    const state = await chrome.runtime.sendMessage({type:'GET_DASHBOARD_STATE'});
    const browserIds = new Set();
    function visit(nodes) {
      for (const node of nodes) {
        if (node.url && !node.unmodifiable) browserIds.add(node.id);
        if (node.children) visit(node.children);
      }
    }
    visit(await chrome.bookmarks.getTree());
    const linked = state.data.records.find((item) => browserIds.has(item.chrome_bookmark_id));
    const unlinked = state.data.records.find((item) => !item.chrome_bookmark_id);
    const del = await chrome.runtime.sendMessage({type:'DELETE_FROM_CHROME_BOOKMARKS', payload:{ids:[linked.id, unlinked.id]}});
    return { removed: del.data.removedFromChrome, failed: del.data.failures.length, retained: del.data.records.some((item) => item.id === unlinked.id) };
  })()`);
  assert.deepEqual(deletion, { removed: 1, failed: 1, retained: true });
  console.log('UX-12 / UX-16 (partial): actual delete count, unlinked data retained, partial failure reported');

  const folder = await evaluate(`(async () => {
    const tree = await chrome.bookmarks.getTree();
    const root = tree[0].children[0];
    const from = await chrome.bookmarks.create({ parentId:root.id, title:'Source folder' });
    const to = await chrome.bookmarks.create({ parentId:root.id, title:'Target folder' });
    const moved = await chrome.runtime.sendMessage({type:'MOVE_CHROME_FOLDER', payload:{folderId:from.id,targetParentId:to.id}});
    const blocked = await chrome.runtime.sendMessage({type:'MOVE_CHROME_FOLDER', payload:{folderId:to.id,targetParentId:from.id}});
    const undone = await chrome.runtime.sendMessage({type:'MOVE_CHROME_FOLDER', payload:moved.data.undoMove});
    const current = (await chrome.bookmarks.get(from.id))[0];
    return { moved:moved.ok, blocked:!blocked.ok, undone:undone.ok, original:current.parentId===from.parentId && current.index===from.index };
  })()`);
  assert.deepEqual(folder, { moved:true, blocked:true, undone:true, original:true });
  console.log('UX-13 / UX-14 (partial): folder move, cycle rejection and precise undo against browser API');

  const applied = await evaluate(`(async () => {
    const [tree] = await chrome.bookmarks.getTree();
    const parent = tree.children[0].id;
    const seed = await chrome.bookmarks.create({parentId:parent,title:'Copy and move seed',url:'https://example.test/apply'});
    const send = (type, payload) => chrome.runtime.sendMessage({type,payload});
    const imported = await send('IMPORT_BROWSER_BOOKMARKS', {mergeMode:'append'});
    const record = imported.data.records.find((item) => item.chrome_bookmark_id === seed.id);
    await send('BULK_UPDATE_RECORDS', {ids:[record.id],patch:{category:'UX test scope'}});
    const run = async (actionMode) => {
      const options = {targetParentId:parent, filterMode:'all', categoryFilter:'UX test scope', actionMode};
      const plan = await send('SYNC_TO_CHROME_BOOKMARKS', {...options,previewOnly:true});
      return (await send('SYNC_TO_CHROME_BOOKMARKS', {...options,previewToken:plan.data.token})).data;
    };
    const copy = await run('copy_new');
    const unchanged = (await chrome.bookmarks.get(seed.id))[0].parentId === parent;
    const move = await run('move_or_create');
    const moved = (await chrome.bookmarks.get(seed.id))[0].parentId !== parent;
    const exportResult = await send('EXPORT_DATA', {format:'csv',ids:[record.id]});
    return {copied:copy.createdBookmarks, unchanged, movedCount:move.movedCount, moved,
      scoped:exportResult.data.content.includes('Copy and move seed') && !exportResult.data.content.includes('Fixture 0')};
  })()`);
  assert.deepEqual(applied, { copied:1, unchanged:true, movedCount:1, moved:true, scoped:true });
  console.log('UX-15: copied without moving original, moved on explicit move; UX-17 (partial): scoped CSV content');

  const replacement = await evaluate(`(async () => {
    const send = (type, payload) => chrome.runtime.sendMessage({type,payload});
    const [before] = await chrome.bookmarks.getTree();
    const options = {targetParentId:before.children[0].id, filterMode:'valid',
      groupBy:'category', actionMode:'replace_all', newRootFolderName:'Replacement fixture'};
    const plan = await send('SYNC_TO_CHROME_BOOKMARKS', {...options,previewOnly:true});
    if (!plan.ok) throw Error(plan.error);
    const blocked = await send('SYNC_TO_CHROME_BOOKMARKS', {...options,previewToken:plan.data.token});
    const unchanged = JSON.stringify((await chrome.bookmarks.getTree())[0]) === JSON.stringify(before);
    const result = await send('SYNC_TO_CHROME_BOOKMARKS', {...options,previewToken:plan.data.token,
      replacementConfirmation:'替換全部書籤'});
    if (!result.ok) throw Error(result.error);
    const [after] = await chrome.bookmarks.getTree();
    const count = (node) => node.url ? 1 : (node.children || []).reduce((sum, child) => sum + count(child), 0);
    const categories = after.children[0].children[0].children.map(({ title }) => title);
    const directOptions = { ...options, newRootFolderName: '' };
    const directPlan = await send('SYNC_TO_CHROME_BOOKMARKS', {...directOptions, previewOnly:true});
    if (!directPlan.ok) throw Error(directPlan.error);
    const direct = await send('SYNC_TO_CHROME_BOOKMARKS', {...directOptions, previewToken:directPlan.data.token,
      replacementConfirmation:'替換全部書籤'});
    if (!direct.ok) throw Error(direct.error);
    const [directTree] = await chrome.bookmarks.getTree();
    return {
      backup: plan.data.backupHtml.includes('https://example.test/apply'),
      blocked: !blocked.ok,
      unchanged,
      completed:result.data.completed,
      exactCount:count(after) === plan.data.count && result.data.createdBookmarks === plan.data.count,
      oldRootsKept: after.children.every((node, index) => node.id === before.children[index].id),
      stagedName:after.children[0].children[0]?.title,
      placedDirectly: direct.data.completed && count(directTree) === plan.data.count
        && JSON.stringify(directTree.children[0].children.map(({ title }) => title)) === JSON.stringify(categories),
    };
  })()`);
  assert.deepEqual(replacement, {
    backup:true, blocked:true, unchanged:true, completed:true, exactCount:true, oldRootsKept:true,
    stagedName:'Replacement fixture', placedDirectly:true,
  });
  console.log('Full replacement: browser backup, mandatory confirmation, exact replacement count and system roots verified');

  const protectedRecordId = await evaluate(`(async () => {
    const url = 'https://chrome.google.com/u/1/webstore/devconsole/example';
    const imported = await chrome.runtime.sendMessage({type:'IMPORT_BOOKMARKS_HTML', payload:{
      html:'<DL><DT><A HREF="' + url + '">Protected developer page</A></DL>', mergeMode:'replace',
    }});
    const record = imported.data.records.find((item) => item.original_url === url);
    const started = await chrome.runtime.sendMessage({type:'START_SCAN'});
    if (!started.ok) throw new Error(started.error);
    return record.id;
  })()`);
  const protectedResult = await until(() => evaluate(`(async () => {
    const state = await chrome.runtime.sendMessage({type:'GET_DASHBOARD_STATE'});
    const record = state.data.records.find((item) => item.id === ${JSON.stringify(protectedRecordId)});
    return record?.checked_at ? [record.check_result, record.is_valid] : null;
  })()`), 'protected developer URL recheck');
  assert.deepEqual(protectedResult, ['BLOCKED_WAF', 'unknown']);
  console.log('Protected developer URL: recheck reports browser restriction rather than a certificate error');

  const importIdentity = await evaluate(`(async () => {
    const send = (type, payload) => chrome.runtime.sendMessage({type,payload});
    const snapshot = await send('GET_DASHBOARD_STATE');
    const original = snapshot.data.records[0];
    const csv = await send('EXPORT_DATA', {format:'csv', ids:[original.id]});
    const json = await send('EXPORT_DATA', {format:'json', ids:[original.id]});
    const item = JSON.parse(json.data.content).items[0];
    const differentUrl = 'https://example.test/other-report';
    const collision = await send('IMPORT_BOOKMARKS_CSV', {
      csvText:'ID,原始網址,書籤標題\\n' + original.id + ',' + differentUrl + ',Different file',
      mergeMode:'merge_update',
    });
    const matching = await send('IMPORT_BOOKMARKS_JSON', {
      jsonText:JSON.stringify({items:[{...item,id:'another-local-id',notes:'Round-trip edit'}]}),
      mergeMode:'merge_update',
    });
    const conflict = await send('IMPORT_BOOKMARKS_JSON', {
      jsonText:JSON.stringify({items:[{...item,original_url:differentUrl,notes:'Do not overwrite'}]}),
      mergeMode:'merge_update',
    });
    return {
      csvHasUid: csv.data.content.includes(item.record_uid) && Boolean(item.record_uid),
      blockedMissingUid:collision.data.insertedCount === 0 && collision.data.conflicts.length === 1,
      updated:matching.data.updatedCount,
      conflict:conflict.data.conflicts.length,
      note:conflict.data.records.find((row) => row.id === original.id).notes,
    };
  })()`);
  assert.deepEqual(importIdentity, { csvHasUid:true, blockedMissingUid:true, updated:1, conflict:1, note:'Round-trip edit' });
  console.log('CSV/JSON identity: missing UID is rejected, persistent UID round trip updates, changed URL conflicts');
  const newFolderMove = await evaluate(`(async () => {
    const send = (type, payload) => chrome.runtime.sendMessage({type,payload});
    const [tree] = await chrome.bookmarks.getTree();
    const targetFolderId = tree.children[0].id;
    const snapshot = await send('GET_DASHBOARD_STATE');
    const id = snapshot.data.records[0].id;
    const newFolderTitle = 'AI folder proposal fixture';
    const payload = { ids: [id], targetFolderId, newFolderTitle };
    const first = await send('MOVE_RECORDS_TO_FOLDER', payload);
    const second = await send('MOVE_RECORDS_TO_FOLDER', payload);
    const children = await chrome.bookmarks.getChildren(targetFolderId);
    return { first: first.ok, second: second.ok, count: children.filter(node => !node.url && node.title === newFolderTitle).length };
  })()`);
  assert.deepEqual(newFolderMove, { first: true, second: true, count: 1 });
  console.log('AI destination apply: creates a suggested folder once and reuses it');
  }
  }
} finally {
  socket?.close();
  browser.kill();
}
