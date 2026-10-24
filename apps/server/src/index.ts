import { config } from './config.js';
import { startServer } from './app.js';

// 想定外の例外でプロセスが落ちると進行中の対戦がすべて中断するので、ここで捕捉して記録する
process.on('uncaughtException', (err) => console.error('uncaughtException:', err));
process.on('unhandledRejection', (reason) => console.error('unhandledRejection:', reason));

if (process.env.NODE_ENV === 'production' && config.commonKeyIsDefault) {
  console.warn('[警告] COMMON_KEY が未設定のため既定値が使われます。この値は公開リポジトリに含まれるので、環境変数で設定してください。');
}

const server = await startServer({ port: config.port, corsOrigin: process.env.CORS_ORIGIN });
console.log(`listening on http://localhost:${server.port} (rooms: ${server.game.rooms.size})`);
