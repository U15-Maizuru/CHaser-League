import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // Web サービスの /organize に置く。Service Worker (通知) も /organize/sw.js から配る
  base: '/organize/',
  plugins: [react()],
  resolve: {
    alias: {
      // 対戦の記録の再生に、Blockly CHaser の盤面の部品 (apps/web) を読み込んで使う。手元用の追加ヘッダは差し込まない (計画 6.2)
      '@blockly-chaser-web': path.resolve(here, '../web/src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    fs: { allow: [path.resolve(here, '../..')] },
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
