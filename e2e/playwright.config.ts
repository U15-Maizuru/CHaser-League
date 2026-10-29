import { defineConfig, devices } from '@playwright/test';

const PORT = 3300;

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  // CI では、ネットワークの往復 (ブラウザ 2 つの対戦など) の速さで、たまに落ちるテストがあるので、失敗したら、2 回まで自動でやり直す
  // (やり直して通ったテストは、結果に「flaky」と出る。何度やっても落ちるものは、そのまま失敗になる)。手元では、やり直さない
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // タブレット(横・縦)。タッチ操作とレイアウトの切り替えを確かめる
    { name: 'tablet-landscape', use: { ...devices['Galaxy Tab S4 landscape'] } },
    { name: 'tablet-portrait', use: { ...devices['Galaxy Tab S4'] } },
  ],
  webServer: {
    // フロントをビルドし、サーバーが配信する本番と同じ構成で起動する
    command: 'pnpm --filter @blockly-chaser/web build && pnpm --filter @blockly-chaser/desktop build && pnpm --filter @blockly-chaser/server start',
    url: `http://localhost:${PORT}/api/rooms`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    cwd: '..',
  },
});
