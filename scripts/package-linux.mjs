// 常設の Linux マシン用に、保守プログラムと実行プログラムを 1 つにまとめた tar.gz を作る。
//
//   pnpm package:linux
//   → dist/chaser-league-<版>-linux.tar.gz   (中: install.sh / uninstall.sh / README.txt / watcher/ / runner/)
//
// それぞれのパッケージ (apps/watcher, apps/runner の package) を作ってから、並べて、まとめの install.sh を付ける。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyDir } from './lib/copy-dir.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const name = `chaser-league-${version}`;
const dist = path.join(root, 'dist');
const stage = path.join(dist, name);

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

for (const app of ['watcher', 'runner']) {
  const appDir = path.join(root, 'apps', app);
  execFileSync('node', ['scripts/build-package.mjs'], { cwd: appDir, stdio: 'inherit' });
  const v = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version;
  copyDir(path.join(appDir, 'dist', `chaser-${app}-${v}`), path.join(stage, app));
}

for (const f of ['install.sh', 'uninstall.sh', 'README.txt']) {
  const text = fs.readFileSync(path.join(root, 'scripts/linux', f), 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(stage, f), text.replaceAll('@VERSION@', version), { mode: f.endsWith('.sh') ? 0o755 : 0o644 });
}

const archiveName = `${name}-linux.tar.gz`;
// 相対パスで渡す (Git Bash の tar は、"C:\..." の C: を、別のマシンの名前と取り違えるので)
execFileSync('tar', ['-czf', archiveName, name], { cwd: dist, stdio: 'inherit' });
console.log(`作りました: ${path.relative(process.cwd(), path.join(dist, archiveName))}`);
