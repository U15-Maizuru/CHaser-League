// Blockly CHaser (@blockly-chaser/*) が、リーグ (@league/*) なしで作れることを確かめる (CI で使う)。
//
//   1. Blockly CHaser のパッケージが、リーグのパッケージに依存していない (package.json と、ソースの import)
//   2. Blockly CHaser の画面だけのビルド (VITE_LEAGUE_URL なし。デスクトップ版が同梱するもの) に、リーグの部品が入っていない
//      (先に `pnpm --filter @blockly-chaser/web build` を実行しておく。pnpm build のあとでは、リーグの部品が入っているので失敗する)
//
// リーグは Blockly CHaser を使ってよいが、逆はだめ。デスクトップ版 (apps/desktop) は、リーグなしで配る。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

/** dir の下のファイル (node_modules・dist は除く) */
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const rel = (p) => path.relative(root, p).replaceAll('\\', '/');

// 1. 依存
const dirs = ['apps', 'packages', 'tools']
  .flatMap((d) => (fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).map((n) => path.join(root, d, n)) : []))
  .concat(path.join(root, 'e2e'));
for (const dir of dirs) {
  const pkgFile = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgFile)) continue;
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  if (!String(pkg.name).startsWith('@blockly-chaser/')) continue;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
  for (const name of Object.keys(deps)) {
    if (name.startsWith('@league/')) problems.push(`${rel(pkgFile)}: リーグのパッケージ ${name} に依存している`);
  }
  for (const file of walk(dir)) {
    if (!/\.(m?[jt]sx?|cjs)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/(from\s+|import\s*\(\s*|require\s*\(\s*)['"]@league\//.test(text)) problems.push(`${rel(file)}: リーグのパッケージ (@league/*) を読み込んでいる`);
  }
}

// 2. 画面だけのビルド
const assets = path.join(root, 'apps/web/dist/assets');
if (!fs.existsSync(assets)) {
  problems.push('apps/web/dist がありません。先に pnpm --filter @blockly-chaser/web build を実行してください');
} else {
  for (const name of fs.readdirSync(assets)) {
    if (!name.endsWith('.js')) continue;
    if (/LeagueSubmitDialog/.test(name) || fs.readFileSync(path.join(assets, name), 'utf8').includes('/api/league')) {
      problems.push(`apps/web/dist/assets/${name}: VITE_LEAGUE_URL なしのビルドに、リーグの部品が入っている`);
    }
  }
}

if (problems.length > 0) {
  console.error(`Blockly CHaser が、リーグなしで作れません:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('Blockly CHaser は、リーグなしで作れます (依存・画面のビルド)');
