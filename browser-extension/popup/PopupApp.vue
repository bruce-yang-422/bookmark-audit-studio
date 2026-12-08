<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, shallowRef } from 'vue';
import { Button, Checkbox, Input, InputTag, Popconfirm, Select, Textarea } from '@arco-design/web-vue';
import '@arco-design/web-vue/es/button/style/css.js';
import '@arco-design/web-vue/es/checkbox/style/css.js';
import '@arco-design/web-vue/es/input/style/css.js';
import '@arco-design/web-vue/es/input-tag/style/css.js';
import '@arco-design/web-vue/es/popconfirm/style/css.js';
import '@arco-design/web-vue/es/select/style/css.js';
import '@arco-design/web-vue/es/textarea/style/css.js';
import { CHECK_RESULT_META, MSG_TYPE } from '../lib/constants.js';
import { suggestBookmarkTags } from '../lib/classifier.js';
import { popupBookmarkUrl } from '../lib/popup-context.js';
import { locales } from '../dashboard/preferences.js';
import { popupMessage } from './messages.js';

const props = defineProps({
  language: { type: Object, required: true },
  theme: { type: Object, required: true },
  changeLanguage: { type: Function, required: true },
  changeTheme: { type: Function, required: true },
});
const t = (source, values) => popupMessage(props.language.value, source, values);
const labels = computed(() => locales[props.language.value]);

const tab = shallowRef(null);
const context = shallowRef(null);
const record = shallowRef(null);
const selectedId = ref('');
const loading = ref(true);
const busy = ref(false);
const checking = ref(false);
const notice = ref('');
const error = ref('');
const form = reactive({ title: '', folderId: '', tags: [], notes: '', check: false });
const url = computed(() => popupBookmarkUrl(tab.value?.url));
const bookmark = computed(() => context.value?.chromeBookmarks.find(({ id }) => id === selectedId.value));
const status = computed(() => CHECK_RESULT_META[record.value?.check_result]);
const folderIndex = computed(() => new Map((context.value?.folders || []).map((folder) => [folder.id, folder])));
const folders = computed(() => Array.from(folderIndex.value.values(), ({ id, title, path, parentId }) => ({
  value: id, label: path, title, parentPath: folderIndex.value.get(parentId)?.path || '',
})));
const selectedParentPath = computed(() => folders.value.find(({ value }) => value === form.folderId)?.parentPath);
const themeIcon = computed(() => ({ auto: 'system', light: 'sun', dark: 'moon' })[props.theme.value]);
const themeOptions = [{ value: 'auto', icon: 'system', label: 13 }, { value: 'light', icon: 'sun', label: 11 }, { value: 'dark', icon: 'moon', label: 12 }];
const themeMenu = ref(null);
function closeThemeMenu() {
  themeMenu.value.open = false;
  themeMenu.value.querySelector('summary').focus();
}
function chooseTheme(value) {
  props.changeTheme(value);
  closeThemeMenu();
}
const suggestedFolder = computed(() => {
  const name = context.value?.suggestedCategory;
  if (bookmark.value || !name || name === '未分類') return null;
  const matches = context.value.folders.filter(({ title }) => title.localeCompare(name, props.language.value, { sensitivity: 'accent' }) === 0);
  return matches.length === 1 && matches[0].id !== form.folderId ? matches[0] : null;
});
const duplicateOptions = computed(() => (context.value?.chromeBookmarks || []).map(({ id, parentId, title }) => ({
  value: id,
  label: `${context.value.folders.find((folder) => folder.id === parentId)?.path || t('資料夾分類')} · ${title}`,
})));

async function send(type, payload = {}) {
  const result = await chrome.runtime.sendMessage({ type, payload });
  if (!result?.ok) throw new Error(result?.error || '操作失敗');
  return result.data;
}

async function loadContext(chromeBookmarkId) {
  const result = await send(MSG_TYPE.GET_POPUP_CONTEXT, { url: url.value, title: tab.value.title, chromeBookmarkId });
  context.value = result;
  selectedId.value = result.selectedId;
  record.value = result.workspaceRecord;
  checking.value = result.checking;
  const folderId = bookmark.value?.parentId || result.lastFolderId;
  form.title = bookmark.value?.title || record.value?.bookmark_title || tab.value.title || url.value;
  form.folderId = result.folders.some(({ id }) => id === folderId) ? folderId
    : (result.folders.find(({ id }) => id === '1') || result.folders[0])?.id || '';
  form.tags = [...(record.value?.tags || [])];
  form.notes = record.value?.notes || '';
}

async function run(action) {
  if (busy.value || loading.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try { await action(); } catch (failure) { error.value = failure.message; }
  finally { busy.value = false; }
}

function save() {
  return run(async () => {
    checking.value = form.check;
    try {
      const result = await send(MSG_TYPE.SAVE_POPUP_BOOKMARK, {
        url: url.value, chromeBookmarkId: selectedId.value, title: form.title, targetFolderId: form.folderId,
        tags: form.tags, notes: form.notes, runCheckAfterSave: form.check,
      });
      await loadContext(result.bookmarkId);
      form.check = false;
      notice.value = '書籤已儲存';
    } catch (failure) {
      checking.value = false;
      throw failure;
    }
  });
}

function recheck() {
  return run(async () => {
    checking.value = true;
    try {
      if (bookmark.value) {
        const data = await send(MSG_TYPE.RECHECK_RECORDS, { popupBookmark: { id: bookmark.value.id, url: url.value } });
        record.value = data.record;
      } else {
        await send(MSG_TYPE.RECHECK_RECORDS, { ids: [record.value.id] });
      }
      notice.value = '已加入檢測佇列';
    } catch (failure) {
      checking.value = false;
      throw failure;
    }
  });
}

function remove(removeBrowser) {
  return run(async () => {
    await send(MSG_TYPE.REMOVE_POPUP_BOOKMARK, { url: url.value, chromeBookmarkId: selectedId.value, removeBrowser });
    checking.value = false;
    await loadContext(removeBrowser ? undefined : selectedId.value);
    notice.value = removeBrowser ? '已移除書籤' : '已從工作台移除';
  });
}

function supplementTags() {
  return run(async () => {
    let metadata;
    try {
      [{ result: metadata }] = await chrome.scripting.executeScript({
        target: { tabId: tab.value.id },
        func: () => ({ title: document.title, description: document.querySelector('meta[name="description"]')?.content || '', url: location.href }),
      });
    } catch { /* Local title and stored summary are still available. */ }
    if (popupBookmarkUrl(metadata?.url) !== url.value) metadata = undefined;
    const suggested = suggestBookmarkTags({
      original_url: url.value, bookmark_title: form.title, page_title: metadata?.title,
      extracted_summary: record.value?.extracted_summary || metadata?.description,
    });
    const added = suggested.filter((tag) => !form.tags.includes(tag));
    form.tags = [...new Set([...form.tags, ...added])];
    notice.value = added.length ? '已加入標籤建議，儲存後生效' : '沒有新標籤建議';
  });
}

function openDashboard() {
  chrome.runtime.sendMessage({ type: MSG_TYPE.OPEN_DASHBOARD, payload: { focusRecordUid: record.value?.record_uid } }).then((result) => {
    if (result?.ok) window.close();
    else error.value = result?.error || '無法開啟工作台';
  }).catch((failure) => { error.value = failure.message; });
}

function onState(message) {
  if (message?.type !== MSG_TYPE.STATE_UPDATED) return;
  const updated = message.payload?.updatedRecord;
  if (updated && updated.id === record.value?.id) {
    const finished = updated.checked_at !== record.value.checked_at;
    record.value = updated;
    if (finished) checking.value = false;
  }
  if (checking.value && message.payload?.job?.status === 'completed') checking.value = false;
}

onMounted(async () => {
  chrome.runtime.onMessage.addListener(onState);
  try {
    [tab.value] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (url.value) await loadContext();
  } catch (failure) {
    error.value = failure.message;
  } finally {
    loading.value = false;
  }
});
onUnmounted(() => chrome.runtime.onMessage.removeListener(onState));
</script>

<template>
  <main class="popup-shell">
    <header class="popup-header">
      <img src="/icons/icon48.png" width="24" height="24" alt="">
      <strong>Bookmark Audit Studio</strong>
      <Button class="popup-workspace-link" size="mini" type="text" @click="openDashboard">{{ t('開啟工作台') }} ↗</Button>
    </header>
    <div class="popup-preferences">
      <select id="popupLanguage" :value="language.value" :aria-label="labels[10]" @change="changeLanguage($event.target.value)">
        <option v-for="(messages, code) in locales" :key="code" :value="code">{{ messages[0] }}</option>
      </select>
      <details ref="themeMenu" class="popup-theme-control"
        @keydown.esc.stop.prevent="closeThemeMenu"
        @focusout="(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }">
        <summary id="popupTheme" :aria-label="`${t('色彩主題')} · ${labels[theme.value === 'auto' ? 13 : theme.value === 'light' ? 11 : 12]}`">
          <svg class="popup-icon" aria-hidden="true"><use :href="`icons/interface.svg#${themeIcon}`" /></svg>
          <svg class="popup-theme-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4 3 3 3-3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </summary>
        <div class="popup-theme-options">
          <button v-for="option in themeOptions" :key="option.value" type="button" :data-theme-option="option.value"
            :aria-pressed="theme.value === option.value" @click="chooseTheme(option.value)">
            <svg class="popup-icon" aria-hidden="true"><use :href="`icons/interface.svg#${option.icon}`" /></svg>
            {{ labels[option.label] }}
          </button>
        </div>
      </details>
    </div>
    <p v-if="loading" class="popup-empty" role="status">{{ t('正在讀取分頁…') }}</p>
    <div v-else-if="!url || !context" class="popup-empty">
      <p>{{ t(error || '此瀏覽器系統頁面無法加入書籤。') }}</p>
      <Button type="primary" @click="openDashboard">{{ t('開啟工作台') }}</Button>
    </div>
    <template v-else>
      <section class="popup-page" :aria-label="t('當前分頁')">
        <div class="popup-page-title">
          <img v-if="tab?.favIconUrl" :src="tab.favIconUrl" width="16" height="16" alt="" @error="$event.target.hidden = true">
          <strong>{{ tab.title || url }}</strong>
        </div>
        <div class="popup-url" :title="url">{{ url }}</div>
        <div class="popup-badges">
          <span :class="{ saved: bookmark }">{{ t(bookmark ? '已收藏於瀏覽器' : '尚未加入書籤') }}</span>
          <span v-if="checking" role="status">{{ t('檢測中') }}…</span>
          <span v-else-if="status" :title="t(status.hint)" :data-check="record.check_result">
            {{ t(status.label) }}{{ record.http_status ? ` · HTTP ${record.http_status}` : '' }}
          </span>
          <time v-if="record?.checked_at" :datetime="record.checked_at">{{ record.checked_at.slice(0, 10) }}</time>
        </div>
      </section>
      <form class="popup-form" id="popupBookmarkForm" @submit.prevent="save">
        <label v-if="duplicateOptions.length > 1" class="popup-field">
          {{ t('此網址有 {count} 筆書籤', { count: duplicateOptions.length }) }}
          <Select :model-value="selectedId" :options="duplicateOptions" :disabled="busy" @change="run(() => loadContext($event))" />
        </label>
        <label class="popup-field">{{ t('書籤標題') }}<Input v-model="form.title" :disabled="busy" /></label>
        <label class="popup-field">
          {{ t('瀏覽器資料夾（實際位置）') }}
          <Select id="popupFolder" v-model="form.folderId" :options="folders" allow-search :disabled="busy">
            <template #label="{ data }">
              <span class="popup-folder-name" :title="data.label">{{ data.title }}</span>
            </template>
            <template #option="{ data }">
              <span class="popup-folder-option" :title="data.label">
                <svg class="popup-icon" aria-hidden="true"><use :href="'icons/interface.svg#folder'" /></svg>
                <span class="popup-folder-copy">
                  <span class="popup-folder-name">{{ data.title }}</span>
                  <small v-if="data.parentPath" class="popup-folder-path">{{ data.parentPath }}</small>
                </span>
              </span>
            </template>
          </Select>
          <small v-if="selectedParentPath" class="popup-folder-path popup-current-path" :title="selectedParentPath">{{ selectedParentPath }}</small>
        </label>
        <Button v-if="suggestedFolder" class="popup-folder-suggestion" size="mini" type="text" :disabled="busy"
          @click="form.folderId = suggestedFolder.id">{{ t('建議資料夾：{path}', { path: suggestedFolder.path }) }}</Button>
        <div class="popup-field">
          <div class="popup-field-heading">
            <label for="popupTags">{{ t('標籤') }}</label>
            <Button size="mini" type="text" :disabled="busy" @click="supplementTags">{{ t('依內容補標籤') }}</Button>
          </div>
          <InputTag id="popupTags" v-model="form.tags" :placeholder="t('輸入後按 Enter')" :disabled="busy" />
        </div>
        <label class="popup-field">{{ t('備註') }}<Textarea v-model="form.notes" :rows="2" :disabled="busy" /></label>
        <div class="popup-check-option">
          <Checkbox v-model="form.check" :disabled="busy">{{ t('儲存後檢測網址與擷取摘要') }}</Checkbox>
        </div>
        <p v-if="record?.extracted_summary" class="popup-summary">{{ record.extracted_summary }}</p>
      </form>
      <div v-if="notice || error" class="popup-feedback" :class="{ 'popup-error': error }" role="status">{{ t(error || notice) }}</div>
      <footer class="popup-actions">
        <Popconfirm v-if="record" :content="t('僅從工作台移除此筆資料？')" :ok-text="t('確認')" :cancel-text="t('取消')" @ok="remove(false)">
          <Button size="mini" type="text" :disabled="busy">{{ t('移出工作台') }}</Button>
        </Popconfirm>
        <Popconfirm v-if="bookmark" :content="t('永久刪除這筆瀏覽器書籤及對應工作台記錄？')" :ok-text="t('確認')" :cancel-text="t('取消')" @ok="remove(true)">
          <Button size="mini" type="text" status="danger" :disabled="busy">{{ t('刪除書籤') }}</Button>
        </Popconfirm>
        <Button v-if="bookmark || record" size="mini" :disabled="busy || checking" @click="recheck">{{ t('立即重測') }}</Button>
        <Button class="popup-save" size="small" type="primary" html-type="submit" form="popupBookmarkForm"
          :loading="busy" :disabled="!form.title.trim() || !form.folderId">{{ t(bookmark ? '儲存變更' : '加入書籤') }}</Button>
      </footer>
    </template>
  </main>
</template>
