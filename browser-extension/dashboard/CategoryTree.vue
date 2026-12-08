<script setup>
import { computed, ref } from 'vue';
import { t } from './preferences.js';
import { categoryPath, moveCategory, reconcileCategoryTree } from '../lib/category-tree.js';

const props = defineProps({
  names: { type: Array, required: true },
  counts: { type: Object, required: true },
  saved: { type: Array, required: true },
});
const emit = defineEmits(['save', 'browse']);
const draft = ref(null);
const previous = ref(null);
const collapsed = ref(new Set());
const selected = ref('');
const destination = ref('');
const destinationQuery = ref('');
const dragging = ref('');
const marker = ref(null);

const current = computed(() => reconcileCategoryTree(props.names, draft.value || props.saved));
const grouped = computed(() => {
  const result = new Map();
  for (const row of current.value) {
    if (!result.has(row.parent)) result.set(row.parent, []);
    result.get(row.parent).push(row);
  }
  return result;
});
const visible = computed(() => {
  const all = [];
  function walk(parent, depth) {
    const siblings = grouped.value.get(parent) || [];
    for (const [index, row] of siblings.entries()) {
      const children = grouped.value.get(row.name) || [];
      const expanded = !collapsed.value.has(row.name);
      all.push({ ...row, depth, children: children.length, expanded, previousSibling: siblings[index - 1]?.name });
      if (expanded) walk(row.name, depth + 1);
    }
  }
  walk(null, 0);
  return all;
});
const destinations = computed(() => current.value
  .filter((row) => !categoryPath(current.value, row.name).includes(selected.value))
  .map((row) => ({ name: row.name, path: categoryPath(current.value, row.name).join(' / ') }))
  .filter(({ name, path }) => name === destination.value ||
    path.toLocaleLowerCase().includes(destinationQuery.value.trim().toLocaleLowerCase())));

function toggle(name) {
  const next = new Set(collapsed.value);
  if (!next.delete(name)) next.add(name);
  collapsed.value = next;
}

function move(name, parent, anchor, after) {
  const next = moveCategory(current.value, name, parent, anchor, after);
  if (next === current.value || JSON.stringify(next) === JSON.stringify(current.value)) return;
  draft.value = next;
  if (parent && collapsed.value.has(parent)) toggle(parent);
}

function promote(row) {
  const parent = current.value.find(({ name }) => name === row.parent);
  if (parent) move(row.name, parent.parent, parent.name, true);
}

function previewPlacement() {
  if (selected.value) move(selected.value, destination.value || null);
  selected.value = '';
}

function save() {
  previous.value = reconcileCategoryTree(props.names, props.saved);
  emit('save', current.value);
  draft.value = null;
}

function undo() {
  if (!previous.value) return;
  emit('save', reconcileCategoryTree(props.names, previous.value));
  previous.value = null;
}

function startDrag(event, name) {
  dragging.value = name;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', name);
}

function dragOver(event, row) {
  const source = current.value.find(({ name }) => name === dragging.value);
  if (!source || source.name === row.name || source.parent !== row.parent) {
    marker.value = null;
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  const bounds = event.currentTarget.getBoundingClientRect();
  marker.value = { name: row.name, after: event.clientY > bounds.top + bounds.height / 2 };
}

function endDrag() {
  dragging.value = '';
  marker.value = null;
}

function drop(event, row) {
  if (marker.value?.name !== row.name) return;
  event.preventDefault();
  move(dragging.value, row.parent, row.name, marker.value.after);
  endDrag();
}
</script>

<template>
  <section class="category-tree-editor">
    <h3>{{ t('套用前的分類結構草稿') }}</h3>
    <p class="muted">{{ t('拖曳調整同層順序。← 升一層，→ 移入前一個同層分類。') }}</p>
    <div class="bulk-controls">
      <button type="button" class="btn btn-primary btn-sm" :disabled="!draft" @click="save">{{ t('儲存分類結構') }}</button>
      <button type="button" class="btn btn-outline btn-sm" :disabled="!draft" @click="draft = null">{{ t('取消預覽') }}</button>
      <button type="button" class="btn btn-outline btn-sm" :disabled="!previous || !!draft" @click="undo">{{ t('復原上次儲存') }}</button>
    </div>
    <p v-if="draft" class="muted" role="status">{{ t('正在預覽，按儲存後才套用分類結構。') }}</p>
    <div v-if="selected" class="bulk-controls">
      <input v-model="destinationQuery" type="search" class="input" :placeholder="t('搜尋目的分類')" :aria-label="t('搜尋目的分類')" />
      <label>{{ t('將「{name}」移至', { name: selected }) }}
        <select v-model="destination" class="select">
          <option value="">{{ t('最上層') }}</option>
          <option v-for="item in destinations" :key="item.name" :value="item.name">{{ item.path }}</option>
        </select>
      </label>
      <button type="button" class="btn btn-outline btn-sm" @click="previewPlacement">{{ t('預覽移動') }}</button>
      <button type="button" class="btn btn-ghost btn-sm" @click="selected = ''">{{ t('取消') }}</button>
    </div>
    <div v-for="row in visible" :key="row.name" class="folder-tree-row category-tree-row"
      :class="{ 'folder-drop-after': marker?.name === row.name && marker.after, 'folder-drop-before': marker?.name === row.name && !marker.after }"
      :style="{ paddingInlineStart: 8 + Math.min(row.depth, 10) * 18 + 'px' }"
      @dragover="dragOver($event, row)" @drop="drop($event, row)">
      <span class="folder-drag-handle" draggable="true" :title="t('拖曳調整同層順序')"
        @dragstart="startDrag($event, row.name)" @dragend="endDrag">
        <svg class="ui-icon" aria-hidden="true"><use :href="'icons/interface.svg#grip'" /></svg>
      </span>
      <button v-if="row.children" type="button" class="btn btn-outline btn-xs"
        :aria-expanded="row.expanded" :aria-label="t(row.expanded ? '收合 {name}' : '展開 {name}', { name: row.name })"
        @click="toggle(row.name)">{{ row.expanded ? '▾' : '▸' }}</button>
      <button type="button" class="link-button category-tree-name" @click="emit('browse', row.name)">
        {{ row.name }} <span class="muted">（{{ counts[row.name] || 0 }}）</span>
      </button>
      <div class="folder-tree-actions">
        <button type="button" class="btn btn-outline btn-sm" :disabled="!row.parent" :aria-label="t('升一層')" :title="t('升一層')" @click="promote(row)">←</button>
        <button type="button" class="btn btn-outline btn-sm" :disabled="!row.previousSibling" :aria-label="t('降一層')" :title="t('降一層')" @click="move(row.name, row.previousSibling)">→</button>
        <button type="button" class="btn btn-outline btn-sm" @click="selected = row.name; destination = row.parent || ''; destinationQuery = ''">{{ t('移至…') }}</button>
      </div>
    </div>
    <p v-if="!visible.length" class="muted">{{ t('目前沒有可整理的分類。') }}</p>
  </section>
</template>
