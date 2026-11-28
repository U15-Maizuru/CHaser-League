import { defineConfig } from 'vitest/config';

// 画面のビルド (vite.config.ts) は root が src/renderer なので、テストの設定は別にする
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
