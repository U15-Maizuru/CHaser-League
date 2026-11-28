import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const blocklyChaserWeb = path.resolve(here, '../web');

// 手元用の追加ヘッダ: local-head.html (無ければ環境変数 LOCAL_HEAD_HTML) があれば、index.html の <head> の末尾に差し込む (Git には入れない。どちらも無ければ何もしない)
function localHead(): Plugin {
  const file = path.join(here, 'local-head.html');
  return {
    name: 'local-head',
    transformIndexHtml: () => {
      // ファイルが優先。無ければ環境変数 LOCAL_HEAD_HTML (ビルドする場所で、ファイルを置けないとき用)
      const html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : (process.env.LOCAL_HEAD_HTML ?? '');
      return html.trim() ? [{ tag: 'head', injectTo: 'head', children: html }] : [];
    },
  };
}

export default defineConfig({
  // Web サービスの /league に置く (Blockly CHaser の画面は / にある)
  base: '/league/',
  plugins: [react(), localHead()],
  resolve: {
    alias: {
      // Blockly CHaser の画面の部品 (apps/web には手を入れず、読み込んで使う)
      '@blockly-chaser-web': path.join(blocklyChaserWeb, 'src'),
      // Blockly CHaser の画面が使う別名 (apps/web/vite.config.ts と同じ)
      '@data': path.resolve(here, '../../data'),
      '@py': path.resolve(here, '../../packages/pylib/py'),
    },
    // Blockly CHaser の部品と、この画面で、同じ React と Blockly を使う (2つ読み込むと動かない)
    dedupe: ['react', 'react-dom', 'blockly'],
  },
  server: {
    fs: { allow: [path.resolve(here, '../..')] },
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
