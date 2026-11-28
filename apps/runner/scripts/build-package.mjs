// 実行プログラムを、Linux に入れるための 1 つのファイル (tar.gz) にまとめる。
//
//   pnpm --filter @league/runner package
//   → apps/runner/dist/chaser-runner-<版>-linux.tar.gz
//
// 中身: 1 つにまとめた lib/runner.mjs と lib/build-images.mjs (Node 22 以上だけ要る)・Bot のイメージを作る素材 (docker/ py/ js/)・
// install.sh・uninstall.sh・systemd の設定。入れ方は docs/league/deploy.md の「試合を動かすマシン」。
//
// packages/driver は、自分の 1 つ上のフォルダ (docker/ py/ js/) を探すので、lib/ の 1 つ上に、同じ並びで置く。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const driverDir = path.resolve(appDir, '../../packages/driver');
const { version } = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
const name = `chaser-runner-${version}`;
const dist = path.join(appDir, 'dist');
const stage = path.join(dist, name);

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'lib'), { recursive: true });

await build({
  entryPoints: { runner: path.join(appDir, 'src/index.ts'), 'build-images': path.join(appDir, 'src/build-images.ts') },
  outdir: path.join(stage, 'lib'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});

// Bot のイメージの素材 (Dockerfile と起動役)。__pycache__ は持っていかない
for (const dir of ['docker', 'py', 'js']) {
  fs.cpSync(path.join(driverDir, dir), path.join(stage, dir), {
    recursive: true,
    filter: (src) => !src.split(path.sep).includes('__pycache__'),
  });
}

for (const f of ['install.sh', 'uninstall.sh', 'chaser-runner.service', 'runner.env.example', 'README.txt']) {
  // Windows で作っても、Linux で動くように、改行は LF にそろえる
  const text = fs.readFileSync(path.join(appDir, 'packaging', f), 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(stage, f), text.replaceAll('@VERSION@', version), { mode: f.endsWith('.sh') ? 0o755 : 0o644 });
}
// Dockerfile や起動役の改行も、LF にそろえる (CRLF だと、コンテナの中で動かない)
for (const dir of ['docker', 'py', 'js']) {
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'));
    }
  };
  walk(path.join(stage, dir));
}

const archiveName = `${name}-linux.tar.gz`;
// 相対パスで渡す (Git Bash の tar は、"C:\..." の C: を、別のマシンの名前と取り違えるので)
execFileSync('tar', ['-czf', archiveName, name], { cwd: dist, stdio: 'inherit' });
console.log(`作りました: ${path.relative(process.cwd(), path.join(dist, archiveName))}`);
