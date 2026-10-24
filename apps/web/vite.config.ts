import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pwa } from './pwa';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), pwa(path.resolve(here, 'public'), path.resolve(here, 'sw.template.js'))],
  resolve: {
    // ゲームのデータ (チュートリアルのステージなど) はリポジトリ直下の data/ にある。画面に同梱して、サーバーなしでも遊べるようにする
    alias: {
      '@data': path.resolve(here, '../../data'),
      // Python のコード (変換器・ライブラリ) は packages/pylib/py にある。テストと同じものを画面にも同梱する
      '@py': path.resolve(here, '../../packages/pylib/py'),
    },
  },
  server: {
    fs: { allow: [path.resolve(here, '../..')] },
    host: true, // タブレットなど LAN 内の端末から開発サーバーに接続できるようにする
    proxy: {
      '/api': 'http://localhost:3000',
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
});
