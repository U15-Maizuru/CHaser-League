import { ConfigError, loadConfig } from './config.js';
import { startService } from './app.js';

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

const running = await startService(config);
console.log(`listening on http://localhost:${running.port} (league data: ${config.dataDir}, languages: ${config.languages.join(', ')})`);
