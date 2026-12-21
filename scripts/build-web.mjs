// Web サービス用に、4つの画面をビルドする。
//   Blockly CHaser の画面 (apps/web → apps/web/dist)  ホームとメニューにリーグの入口を出す設定 (VITE_LEAGUE_URL) を付ける
//   リーグの画面 (apps/league-web → apps/league-web/dist)
//   スマホの管理画面 (apps/manage-web → apps/manage-web/dist。/manage で配る)
//   主催者の画面 (apps/organize-web → apps/organize-web/dist。/organize で配る)
// Web サービス (apps/service) は、どれも既定の場所から配る (WEB_DIST・LEAGUE_WEB_DIST・MANAGE_WEB_DIST・ORGANIZE_WEB_DIST で変えられる)。
//
// VITE_LEAGUE_URL を付けるのはここだけ。デスクトップ版 (apps/desktop) や、Blockly CHaser の画面だけのビルド
// (pnpm --filter @blockly-chaser/web build) には付かないので、そちらの画面にはリーグが出てこない。
// (Windows の Git Bash で `VITE_LEAGUE_URL=/league` と書くと、/league が Windows のパスに書き換えられるので、
//  環境変数は Node から渡す)

import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, env = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

run('pnpm --filter @blockly-chaser/web build', { VITE_LEAGUE_URL: '/league' });
run('pnpm --filter @league/web build');
run('pnpm --filter @league/manage-web build');
run('pnpm --filter @league/organize-web build');
