// 開発中の Electron アプリの起動 (管理アプリ・常設 PC 用アプリ・Blockly CHaser のデスクトップ版で共通)。
// アプリの build.mjs でビルドしてから、Electron を起動する。引数 (--smoke など) は、そのままアプリに渡す。
// VS Code などの端末は ELECTRON_RUN_AS_NODE=1 を持っていることがあり、そのままだと Electron がただの Node として動いてしまう。
// そのため、この変数を外して起動する。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** appUrl: アプリの start.mjs の import.meta.url (Electron は、アプリの依存から探す) */
export async function startElectron(appUrl) {
  const here = path.dirname(fileURLToPath(appUrl));
  const electron = createRequire(appUrl)('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  await import(pathToFileURL(path.join(here, 'build.mjs')).href);
  const child = spawn(electron, [here, ...process.argv.slice(2)], { stdio: 'inherit', env });
  child.on('exit', (code) => process.exit(code ?? 0));
}
