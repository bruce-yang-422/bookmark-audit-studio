import { createApp } from 'vue';
import Toolbar from './Toolbar.vue';

createApp(Toolbar).mount('#workspace-actions');
await import('./dashboard.js');
