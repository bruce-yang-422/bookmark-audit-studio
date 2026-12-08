import { createApp, ref, watchEffect } from 'vue';
import PopupApp from './PopupApp.vue';
import { locales } from '../dashboard/preferences.js';
import './popup.css';

const system = matchMedia('(prefers-color-scheme: dark)');
const themes = ['light', 'dark', 'auto'];
const language = ref('zh-TW');
const theme = ref('auto');
function readPreferences() {
  const savedLanguage = localStorage.getItem('interfaceLocale');
  const savedTheme = localStorage.getItem('interfaceTheme');
  language.value = Object.hasOwn(locales, savedLanguage) ? savedLanguage : 'zh-TW';
  theme.value = themes.includes(savedTheme) ? savedTheme : 'auto';
}
function applyTheme() {
  const choice = theme.value;
  const dark = choice === 'dark' || (choice !== 'light' && system.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (dark) document.body.setAttribute('arco-theme', 'dark');
  else document.body.removeAttribute('arco-theme');
}
readPreferences();
watchEffect(() => {
  document.documentElement.lang = language.value;
  applyTheme();
});
system.addEventListener('change', applyTheme);
window.addEventListener('storage', readPreferences);
createApp(PopupApp, {
  language,
  theme,
  changeLanguage(value) {
    localStorage.setItem('interfaceLocale', value);
    language.value = value;
  },
  changeTheme(value) {
    localStorage.setItem('interfaceTheme', value);
    theme.value = value;
  },
}).mount('#popup');
