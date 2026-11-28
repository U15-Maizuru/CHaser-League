import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Web サービスの /manage に置く。Service Worker (通知) も /manage/sw.js から配る
  base: '/manage/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
