import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const blocklyChaserWeb = path.resolve(here, '../web');

// 画面は file:// で読むので、パスは相対にする
export default defineConfig({
  root: path.join(here, 'src/renderer'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      // 代理エントリーで、ブロックのファイル (.blch) を JavaScript にする変換 (リーグの画面と同じ。apps/web には手を入れず、読み込んで使う)
      '@blockly-chaser-web': path.join(blocklyChaserWeb, 'src'),
      // Blockly CHaser の画面の部品が使う別名 (apps/league-web/vite.config.ts と同じ)
      '@data': path.resolve(here, '../../data'),
      '@py': path.resolve(here, '../../packages/pylib/py'),
    },
    // Blockly CHaser の部品と、この画面で、同じ React と Blockly を使う
    dedupe: ['react', 'react-dom', 'blockly'],
  },
  server: { fs: { allow: [path.resolve(here, '../..')] } },
  build: { outDir: path.join(here, 'dist/renderer'), emptyOutDir: true },
});
