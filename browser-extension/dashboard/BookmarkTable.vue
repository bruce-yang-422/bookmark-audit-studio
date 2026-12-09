<script setup>
import { computed } from 'vue';
import { Table as ATable, TableColumn as ATableColumn } from '@arco-design/web-vue';
import { t } from './preferences.js';
import '@arco-design/web-vue/es/table/style/css.js';

const props = defineProps({
  rows: { type: Array, required: true },
  selected: { type: Set, required: true },
  sortField: { type: String, required: true },
  sortDir: { type: String, required: true },
  hiddenColumns: { type: Set, required: true },
});
const emit = defineEmits(['select', 'select-page', 'sort', 'edit', 'recheck', 'filter-tag']);
const selectedOnPage = computed(() => props.rows.filter((row) => props.selected.has(row.id)).length);
const columns = [
  { field: 'bookmark_title', title: '書籤標題 / 網址 / 摘要', slot: 'bookmark', width: 320 },
  { field: 'folder_path', title: '資料夾分類', slot: 'folder', width: 160 },
  { field: 'tags', title: '標籤', slot: 'category', width: 145 },
  { field: 'check_result', title: '檢測狀態', slot: 'status', width: 140 },
  { field: 'checked_at', title: '檢測時間', slot: 'time', width: 145 },
];
const visibleColumns = computed(() => columns.filter(({ slot }) => !props.hiddenColumns.has(slot)));

function safeLink(url) {
  try {
    const link = new URL(url);
    return ['http:', 'https:', 'ftp:'].includes(link.protocol) ? link.href : undefined;
  } catch {
    return undefined;
  }
}
</script>

<template>
  <a-table row-key="id" :data="rows" :pagination="false" :scroll="{ x: 1050 }">
    <template #columns>
      <a-table-column :width="48">
        <template #title>
          <input type="checkbox" :aria-label="t('勾選當頁')"
            :disabled="!rows.length" :checked="rows.length > 0 && selectedOnPage === rows.length"
            :indeterminate="selectedOnPage > 0 && selectedOnPage < rows.length"
            @change="emit('select-page', $event.target.checked)" />
        </template>
        <template #cell="{ record }">
          <input type="checkbox" :aria-label="record.bookmark_title" :checked="selected.has(record.id)"
            @change="emit('select', record.id, $event.target.checked)" />
        </template>
      </a-table-column>
      <a-table-column v-for="column in visibleColumns" :key="column.field" :width="column.width">
        <template #title>
          <button type="button" class="btn btn-ghost btn-sm" @click="emit('sort', column.field)">
            {{ t(column.title) }}
            <span v-if="sortField === column.field" aria-hidden="true">{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
          </button>
        </template>
        <template #cell="{ record }">
          <template v-if="column.slot === 'bookmark'">
            <button type="button" class="cell-title link-button" @click="emit('edit', record.id)">{{ record.bookmark_title }}</button>
            <div class="cell-url">{{ record.original_url }}</div>
          </template>
          <span v-else-if="column.slot === 'folder'" class="muted">{{ record.folder_path || '未分類' }}</span>
          <template v-else-if="column.slot === 'category'">
            <div v-if="record.tags?.length" class="cell-tags">
              <button v-for="tag in [...new Set(record.tags)].slice(0, 3)" :key="tag" type="button"
                class="mini-tag" :title="tag" @click="emit('filter-tag', tag)">#{{ tag }}</button>
              <button v-if="new Set(record.tags).size > 3" type="button" class="mini-tag mini-tag-more"
                :aria-label="t('編輯書籤')"
                @click="emit('edit', record.id)">+{{ new Set(record.tags).size - 3 }}</button>
            </div>
          </template>
          <template v-else-if="column.slot === 'status'">
            <button type="button" class="status-pill link-button" :data-check-result="record.skip_scan ? 'UNCHECKED' : record.check_result"
              :title="t(record.skip_scan ? '檢測例外' : record.statusMeta.hint)" @click="emit('edit', record.id)">{{ t(record.skip_scan ? '檢測例外' : record.statusMeta.label) }}</button>
          </template>
          <span v-else class="muted">{{ record.checked_at?.replace('T', ' ').replace('Z', '') || t('尚未檢測') }}</span>
        </template>
      </a-table-column>
      <a-table-column :title="t('操作')" :width="200">
        <template #cell="{ record }">
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm bookmark-details-button" aria-haspopup="dialog"
              aria-controls="recordDrawer" @click="emit('edit', record.id)">{{ t('詳細資料') }}</button>
            <a v-if="safeLink(record.is_valid ? record.final_url || record.original_url : record.original_url)"
              class="btn btn-outline btn-sm" :href="safeLink(record.is_valid ? record.final_url || record.original_url : record.original_url)"
              target="_blank" rel="noopener noreferrer">{{ t('開啟網站') }}</a>
            <button type="button" class="btn btn-ghost btn-sm" :title="t('重新檢測')" :aria-label="t('重新檢測')"
              @click="emit('recheck', record.id)">
              <svg class="ui-icon" aria-hidden="true"><use :href="'icons/interface.svg#refresh'" /></svg>
            </button>
          </div>
        </template>
      </a-table-column>
    </template>
    <template #empty>{{ t('目前沒有符合條件的書籤') }}</template>
  </a-table>
</template>
