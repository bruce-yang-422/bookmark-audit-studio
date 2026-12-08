import { cpSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const extensionFiles = ['manifest.json', 'background', 'offscreen', 'lib', 'icons'];

function* watchPaths(path) {
  yield path;
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path)) yield* watchPaths(resolve(path, entry));
  }
}

export default defineConfig({
  root,
  base: './',
  plugins: [
    vue(),
    {
      name: 'extension-files',
      buildStart() {
        for (const entry of extensionFiles) {
          for (const path of watchPaths(resolve(root, entry))) this.addWatchFile(path);
        }
      },
      writeBundle() {
        writeFileSync(resolve(root, 'dist', '.gitkeep'), '');
        for (const entry of extensionFiles) {
          cpSync(resolve(root, entry), resolve(root, 'dist', entry), { recursive: true });
        }
      },
    },
  ],
  build: {
    rollupOptions: {
      input: { dashboard: resolve(root, 'dashboard.html'), popup: resolve(root, 'popup.html') },
    },
  },
});
