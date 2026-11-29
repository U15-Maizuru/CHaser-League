// 保守プログラムを、Linux に入れるための 1 つのファイル (tar.gz) にまとめる。
//
//   pnpm --filter @league/watcher package
//   → apps/watcher/dist/chaser-watcher-<版>-linux.tar.gz
//
// 中身: 1 つにまとめた watcher.mjs (node_modules は要らない。Node 22 以上だけ要る)・install.sh・uninstall.sh・systemd の設定。
// 入れ方は docs/league/watcher.md。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
const name = `chaser-watcher-${version}`;
const dist = path.join(appDir, 'dist');
const stage = path.join(dist, name);

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

await build({
  entryPoints: [path.join(appDir, 'src/index.ts')],
  outfile: path.join(stage, 'watcher.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // 1 つにまとめた ESM の中で、require を使う依存があっても動くように
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});

for (const f of ['install.sh', 'uninstall.sh', 'chaser-watcher.service', 'watcher.env.example', 'README.txt']) {
  // Windows で作っても、Linux で動くように、改行は LF にそろえる
  const text = fs.readFileSync(path.join(appDir, 'packaging', f), 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(stage, f), text.replaceAll('@VERSION@', version), { mode: f.endsWith('.sh') ? 0o755 : 0o644 });
}

const archiveName = `${name}-linux.tar.gz`;
const archive = path.join(dist, archiveName);
// 相対パスで渡す (Git Bash の tar は、"C:\..." の C: を、別のマシンの名前と取り違えるので)
execFileSync('tar', ['-czf', archiveName, name], { cwd: dist, stdio: 'inherit' });
console.log(`作りました: ${path.relative(process.cwd(), archive)}`);
