import { ConfigError, loadConfig } from './config.js';
import { startService, type RunningService } from './app.js';

// 想定外の例外でプロセスが落ちると、進行中の対戦 (Blockly CHaser の部屋) がすべて中断するので、ここで捕捉して記録する
process.on('uncaughtException', (err) => console.error('uncaughtException:', err));
process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));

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

if (process.env.NODE_ENV === 'production' && !process.env.COMMON_KEY) {
  console.warn('[警告] COMMON_KEY が未設定のため、Blockly CHaser の既定値が使われます。この値は公開リポジトリに含まれるので、環境変数で設定してください。');
}

// 復元でファイルを置き換えたあとは、プロセスを終えずに、同じプロセスの中でサービスを作り直して、ファイルを読み直す。
// プロセスを終えると、永続ディスクのないサービス (Render の無料プランなど) では、再起動のときにファイルが消えて、戻したデータも失われる
let running: RunningService;
const start = async (): Promise<void> => {
  running = await startService(config, { onRestored: () => void reload() });
  console.log(`listening on http://localhost:${running.port} (league data: ${config.dataDir}, languages: ${config.languages.join(', ')})`);
};
const reload = async (): Promise<void> => {
  console.log('[league] 復元したデータを読み直します (サービスを作り直します。プロセスは続けます)');
  try {
    await running.close();
    await start();
  } catch (e) {
    // 作り直せなければ、終えて、自動の再起動に任せる (永続ディスクがあれば、戻したデータは残る)
    console.error('[league] 読み直しに失敗しました。終了します:', e);
    process.exit(1);
  }
};
try {
  await start();
} catch (e) {
  // 起動できなければ、わけを 1 行で出して、終了コード 1 で終える (見張る側が失敗に気づけるように)
  if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') console.error(`[起動] ポート ${config.port} はほかのプログラムが使っています。止めるか、PORT で別のポートを指定してください`);
  else console.error('[起動] サービスを始められませんでした:', e);
  process.exit(1);
}
