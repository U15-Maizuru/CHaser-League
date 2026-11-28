// 開発中の起動: ビルドしてから Electron を起動する。引数 (--smoke など) は、そのままアプリに渡す。
// VS Code などの端末は ELECTRON_RUN_AS_NODE=1 を持っていることがあり、そのままだと Electron がただの Node として動いてしまう。
// そのため、この変数を外して起動する (Blockly CHaser のデスクトップ版と同じ)。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

await import('./build.mjs');
const child = spawn(electron, [here, ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
