import { createApp } from 'vue';
import Toolbar from './Toolbar.vue';
import { initializePreferences } from './preferences.js';

initializePreferences();
createApp(Toolbar).mount('#workspace-actions');
await import('./dashboard.js');
