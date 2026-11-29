// 子プロセス (保守プログラム・実行プログラム) の、最初に読み込むもの。
// 環境変数 HTTPS_PROXY / HTTP_PROXY / NO_PROXY があれば、fetch をそのプロキシ経由にする (メインが、Windows の設定から作って渡す)。
// 子プロセスの Node (Electron 33 では Node 20) には、環境変数のプロキシ対応がないので、undici で足す。
// 環境変数がなければ、何もしない (直接つなぐ)。
//
// 注意: 手元の確認では、NO_PROXY に localhost が入っていると、localhost への通信は、プロキシを通らない (正しい動き)。
//       Windows の環境変数に NO_PROXY が入っていないか、確かめるときは、気をつける。

import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

if (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy) {
  // EnvHttpProxyAgent は、作るときに「実験的」という警告を 1 回出す。記録がうるさくなるので、この警告だけ出さない
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
    const first = args[0] as { code?: string } | string | undefined;
    if (typeof first === 'object' && first?.code === 'UNDICI-EHPA') return;
    return (emit as (...a: unknown[]) => void).call(process, warning, ...args);
  }) as typeof process.emitWarning;
  try {
    setGlobalDispatcher(new EnvHttpProxyAgent());
  } finally {
    process.emitWarning = emit;
  }
}
