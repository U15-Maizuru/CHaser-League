// 管理アプリのビルド。
//   メイン (src/main/main.ts) と、プリロード (src/preload/preload.ts) を、依存ごと 1 つのファイルにまとめる (electron だけ外に残す)。
//   画面 (src/renderer) は Vite でビルドする。
// Blockly CHaser のデスクトップ版 (apps/desktop/build.mjs) と同じ作り。--no-renderer で、画面のビルドを省ける (メインだけ直したとき)。
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(here, 'dist'), { recursive: true });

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
    target: 'node22',
    external: ['electron'],
    sourcemap: true,
    logLevel: 'info',
  });
}

// アプリのアイコン (ウィンドウ・トレイで使う)
fs.copyFileSync(path.join(here, 'build/icon.png'), path.join(here, 'dist/icon.png'));

if (!process.argv.includes('--no-renderer')) {
  execSync('pnpm exec vite build', { cwd: here, stdio: 'inherit' });
}
