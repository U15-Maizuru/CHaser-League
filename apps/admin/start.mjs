// 開発中の起動: ビルドしてから Electron を起動する。引数 (--smoke など) は、そのままアプリに渡す (scripts/lib/start-electron.mjs)
import { startElectron } from '../../scripts/lib/start-electron.mjs';

await startElectron(import.meta.url);
