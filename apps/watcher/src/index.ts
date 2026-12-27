// 保守プログラムを起動する。常設の PC (画面なし) で動かす。
//
//   LEAGUE_SERVICE_URL   Web サービスの URL
//   LEAGUE_ADMIN_TOKEN   管理 API の合言葉 (強い権限。実行プログラムとは、別の設定ファイルに置く)
//
// することは、バックアップを定期的に取る・サーバーのデータが空になっていたら自動で戻す・実行プログラムの停止と期限の知らせ・
// 管理アプリが見られるようにサーバーへ報告する・管理アプリからの「このバックアップで戻して」の依頼を受ける。
// バックアップの間隔・残す数・自動で戻すかは、管理アプリで決めた設定 (サーバーが持っている) に従う。

import path from 'node:path';
import { AdminClient } from '@league/invite/client';
import { BackupManager, ExpiryAlert, RevocationBackup, RunnerAlert, ServerEmptyAgainError } from '@league/ops';
import { ConfigError, defaultAgentId, loadConfig } from './config.js';
import { BackupLister, NoteBuffer, RestoreStore, runCycle, SettingsCache } from './cycle.js';
import { STATE_PREFIX, type WatchState } from './state.js';

let config;
try {
  config = loadConfig();
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`[設定] ${e.message}`);
    process.exit(1);
  }
  throw e;
}

const notes = new NoteBuffer();
/** 標準出力と、サーバーへの報告 (管理アプリで見られる) の、両方に残す */
const log = (message: string): void => {
  console.log(`[保守] ${new Date().toISOString()} ${message}`);
  notes.add(message);
};

const client = new AdminClient({ baseUrl: config.serviceUrl, token: config.adminToken, timeoutMs: 30_000 });
const manager = new BackupManager({ dir: path.join(config.dataDir, 'backups') });
const runnerAlert = new RunnerAlert({
  onStale: (minutes) => log(`試合の実行プログラムとの通信が、${minutes} 分前から途絶えています。試合が進んでいないかもしれません`),
  onRecovered: () => log('試合の実行プログラムとの通信が戻りました'),
});
const expiryAlert = new ExpiryAlert({
  onSoon: (key, hours) => log(`${key === 'publicRanking' ? 'ランキングの公開' : '一般参加の受付'}が、あと約 ${hours} 時間で終わります`),
});
const deps = {
  client,
  manager,
  cache: new SettingsCache(path.join(config.dataDir, 'settings-cache.json')),
  runnerAlert,
  expiryAlert,
  notes,
  restoreStore: new RestoreStore(path.join(config.dataDir, 'last-restore.json')),
  lister: new BackupLister(manager),
  revocation: new RevocationBackup(),
  agentId: config.agentId ?? defaultAgentId(),
  onState: (state: WatchState | null) => console.log(STATE_PREFIX + JSON.stringify(state)),
  log,
};

const controller = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => controller.abort());

log(`${config.serviceUrl} を監視します (${Math.round(config.intervalMs / 1000)} 秒ごと。バックアップの置き場: ${path.join(config.dataDir, 'backups')})`);

let failures = 0;
let lastError = '';
while (!controller.signal.aborted) {
  let wait = config.intervalMs;
  try {
    await runCycle(deps);
    if (failures > 0) log('サーバーとのやり取りが、戻りました');
    failures = 0;
    lastError = '';
  } catch (e) {
    failures += 1;
    const message = e instanceof Error ? e.message : String(e);
    // 同じ失敗は、続けて何度も記録しない (つながらないときに、記録があふれないように)
    if (message !== lastError) log(e instanceof ServerEmptyAgainError ? message : `失敗しました: ${message}`);
    lastError = message;
    // サーバーが落ちているときは、待ち時間を伸ばす (最大 5 分)
    wait = Math.min(5 * 60_000, config.intervalMs * 2 ** Math.min(failures - 1, 5));
    runnerAlert.reset();
    expiryAlert.reset();
  }
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, wait);
    controller.signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
}
log('止まります');
