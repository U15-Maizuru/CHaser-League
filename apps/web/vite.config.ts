import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pwa } from './pwa';

const here = path.dirname(fileURLToPath(import.meta.url));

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
  plugins: [react(), localHead(), pwa(path.resolve(here, 'public'), path.resolve(here, 'sw.template.js'))],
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
