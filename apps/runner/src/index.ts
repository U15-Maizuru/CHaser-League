// 試合の実行プログラムを起動する。
//
//   LEAGUE_SERVICE_URL   Web サービスの URL
//   LEAGUE_RUNNER_TOKEN  Web サービスと同じ合言葉
//   LEAGUE_RUNNER_ID     ログ用の名前 (省略時はホスト名)
//
// 他人の提出プログラムを動かすので、Docker が動いていなければ起動しない。
// 自分のプログラムだけで試すときに限り、LEAGUE_RUNNER_UNSAFE_LOCAL=1 で隔離なしにできる。

import os from 'node:os';
import { isDockerReady } from '@league/driver';
import { runLoop } from './runner.js';

const serviceUrl = process.env.LEAGUE_SERVICE_URL;
const token = process.env.LEAGUE_RUNNER_TOKEN;
if (!serviceUrl || !token) {
  console.error('[設定] LEAGUE_SERVICE_URL と LEAGUE_RUNNER_TOKEN を設定してください');
  process.exit(1);
}
if (!serviceUrl.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(serviceUrl)) {
  console.error('[設定] 合言葉を送るので、LEAGUE_SERVICE_URL は https にしてください (localhost を除く)');
  process.exit(1);
}

const unsafe = process.env.LEAGUE_RUNNER_UNSAFE_LOCAL === '1';
if (!unsafe && !(await isDockerReady())) {
  console.error('[起動] Docker が動いていません。提出プログラムは Docker の中でしか動かしません');
  process.exit(1);
}
if (unsafe) console.warn('[警告] 隔離なしで動かします。自分のプログラムだけで試すときに限ってください');

const controller = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => controller.abort());

console.log(`[runner] ${serviceUrl} から試合を受け取ります (${unsafe ? '隔離なし' : 'Docker'})`);
await runLoop(
  { serviceUrl, token, runnerId: process.env.LEAGUE_RUNNER_ID ?? os.hostname(), sandbox: unsafe ? 'none' : 'docker' },
  controller.signal,
);
