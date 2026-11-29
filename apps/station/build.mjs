// 常設 PC 用アプリのビルド。
//   メイン (src/main/main.ts) と、プリロード (src/preload/preload.ts) を、依存ごと 1 つのファイルにまとめる (electron だけ外に残す)。
//   画面 (src/renderer) は、そのまま dist/renderer に写す (素の HTML・JS・CSS)。
//   子プロセスで動かす保守プログラム・実行プログラム・イメージを作るもの (apps/watcher, apps/runner) を、1 つずつのファイルにまとめて、
//   dist/engine/lib に置く。Bot のイメージの素材 (docker/ py/ js/) は、packages/driver から写して、lib の 1 つ上に置く
//   (packages/driver は、自分の 1 つ上のフォルダから素材を探すため)。
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const apps = path.resolve(here, '..');
const dist = path.join(here, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'engine', 'lib'), { recursive: true });

for (const [entry, outfile] of [
  ['src/main/main.ts', 'dist/main.cjs'],
  ['src/preload/preload.ts', 'dist/preload.cjs'],
]) {
  await build({
    entryPoints: [path.join(here, entry)],
    outfile: path.join(here, outfile),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: true,
    logLevel: 'info',
  });
}

// 子プロセスは、Electron の中の Node (Electron 33 では Node 20) で動く
await build({
  entryPoints: {
    watcher: path.join(here, 'src/engine/watcher.ts'), // プロキシの差し込み (src/engine/proxy.ts) を先に読み込む入口
    runner: path.join(here, 'src/engine/runner.ts'),
    'build-images': path.join(apps, 'runner/src/build-images.ts'),
  },
  outdir: path.join(dist, 'engine/lib'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});

// (fs.cpSync は、Node 22.23 (Windows) で、フォルダの再帰コピーが異常終了することがあるので、自前でコピーする)
function copyDir(from, to, skip = () => false) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(e.name)) continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst, skip);
    // Dockerfile と起動役は、改行を LF にそろえる (CRLF だと、コンテナの中で動かない)
    else if (/\.(png|ico)$/.test(e.name)) fs.copyFileSync(src, dst);
    else fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n'));
  }
}
for (const dir of ['docker', 'py', 'js']) copyDir(path.join(apps, '../packages/driver', dir), path.join(dist, 'engine', dir), (n) => n === '__pycache__');

copyDir(path.join(here, 'src/renderer'), path.join(dist, 'renderer'));
fs.copyFileSync(path.join(here, 'build/icon.png'), path.join(dist, 'icon.png'));
