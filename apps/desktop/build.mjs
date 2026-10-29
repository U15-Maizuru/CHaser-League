// main.ts を、サーバー (と、その依存) ごと 1 つのファイルにまとめる。electron だけは外に残す。
// --dist のときは、配布用に画面 (web/dist) をビルドしておく。
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.argv.includes('--dist') || process.argv.includes('--web')) {
  execSync('pnpm --filter @blockly-chaser/web build', { cwd: path.resolve(here, '../..'), stdio: 'inherit' });
}

await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(here, 'dist/main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  // Electron の ESM の読み込みは、'electron' の取り込みでつまずく版がある。CommonJS にまとめ、import.meta.url は同じ意味の値に置き換える
  define: { 'import.meta.url': '__importMetaUrl' },
  banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
  sourcemap: true,
  logLevel: 'info',
});
