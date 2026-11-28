// Web サービス用に、2つの画面をビルドする。
//   Blockly CHaser の画面 (apps/web → apps/web/dist)
//   リーグの画面 (apps/league-web → apps/league-web/dist)
// Web サービス (apps/service) は、どちらも既定の場所から配る (WEB_DIST・LEAGUE_WEB_DIST で変えられる)。

import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, env = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

run('pnpm --filter @blockly-chaser/web build');
run('pnpm --filter @league/web build');
