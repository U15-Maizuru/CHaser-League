// 版の番号を、全部のパッケージと、.blch に書く版 (APP_VERSION) にそろえて書き込む。
// Blockly CHaser・リーグ・管理アプリ・station などは、全部同じ番号で上げる (README の「版の番号」)。
// 使い方: node scripts/set-version.mjs 3.0.1
// station は、版が変わったときだけ Bot の Docker イメージを作り直すので、リリースのたびに必ず上げる。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('使い方: node scripts/set-version.mjs <版> (例: 3.0.1)');
  process.exit(1);
}

// 追跡している package.json (node_modules や作業用のコピーは入らない)
const files = execFileSync('git', ['ls-files', '*package.json'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !f.includes('node_modules'));
for (const f of files) {
  const file = path.join(root, f);
  const text = fs.readFileSync(file, 'utf8');
  if (!/"version":\s*"[^"]*"/.test(text)) continue;
  // 書式 (並び・改行) を変えないように、版の行だけ置き換える
  fs.writeFileSync(file, text.replace(/("version":\s*)"[^"]*"/, `$1"${version}"`));
  console.log(`${f}: ${version}`);
}

const blch = path.join(root, 'apps/web/src/blockly/files.ts');
const src = fs.readFileSync(blch, 'utf8');
fs.writeFileSync(blch, src.replace(/(export const APP_VERSION = )'[^']*'/, `$1'${version}'`));
console.log(`apps/web/src/blockly/files.ts (APP_VERSION): ${version}`);
