// コマンドラインの入口。実際の処理は commands.ts (remote だけ remote.ts)。
// 実行: pnpm --filter @league/invite invite <コマンド> ...   (Node 22 が TypeScript をそのまま実行する)
import { runCli } from './commands.ts';
import { runRemote } from './remote.ts';

const argv = process.argv.slice(2);
const ctx = {
  out: (text: string) => process.stdout.write(text),
  err: (text: string) => process.stderr.write(text),
  env: process.env,
  now: Date.now(),
};

process.exitCode = argv[0] === 'remote' ? await runRemote(argv.slice(1), ctx) : runCli(argv, ctx);
