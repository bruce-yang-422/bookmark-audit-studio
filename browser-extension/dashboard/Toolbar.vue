<script setup>
import { Button as AButton } from '@arco-design/web-vue';
import '@arco-design/web-vue/es/button/style/css.js';
import { phrases } from './preferences.js';
</script>

<template>
  <a-button id="topBtnBrowserImport" type="primary" size="small">
    {{ phrases[7] }}
  </a-button>
  <label class="btn btn-outline btn-sm" for="topFileInput">
    {{ phrases[8] }}
    <input id="topFileInput" type="file" accept=".html,.htm" hidden />
  </label>
  <a-button id="topBtnOpenExport" type="secondary" size="small">
    {{ phrases[9] }}
  </a-button>
</template>
