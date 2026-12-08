<script setup>
import { Button as AButton } from '@arco-design/web-vue';
import '@arco-design/web-vue/es/button/style/css.js';
</script>

<template>
  <a-button id="topBtnBrowserImport" type="primary" size="small">
    一鍵讀取瀏覽器書籤
  </a-button>
  <label class="btn btn-outline btn-sm" for="topFileInput">
    匯入 bookmarks.html
    <input id="topFileInput" type="file" accept=".html,.htm" hidden />
  </label>
  <a-button id="topBtnOpenExport" type="secondary" size="small">
    匯出 / 匯入報表 (CSV / JSON)
  </a-button>
</template>
