// Python 実行用 Worker の通信先を、Pyodide の配置先だけに限定する CSP ヘッダの値を作る。
// 出典: 旧版 blockly-chaser-maizuru-legacy の tool/worker_csp.js (55aee97, v2.7.0+MZ)。配置先のパスを Blockly CHaser に合わせて /pyodide/ にした。
//
// Worker 内の生徒のコードに外部と通信させないため。worker.js 側でも fetch 等を無効化しているが、その手前の守り。
// パスで絞るには 'self' が使えず、オリジンまで書く必要があるため、リクエストごとに組み立てる。
// Host が想定外の文字を含む場合は、同一オリジン全体を許可する値に戻す (ヘッダへの文字の差し込みを防ぐ)。

import type { Request } from 'express';

/** Pyodide 一式 (worker.js / pyodide.asm.wasm / python_stdlib.zip など) の配置先 */
export const PYODIDE_PATH = '/pyodide/';
/** CSP を付ける Worker のスクリプト */
export const WORKER_SCRIPT_PATH = PYODIDE_PATH + 'worker.js';

const SAFE_HOST = /^[A-Za-z0-9.-]+(:[0-9]{1,5})?$|^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$/;

export function workerCspHeader(protocol: string, host: string | undefined): string {
  if ((protocol !== 'http' && protocol !== 'https') || typeof host !== 'string' || !SAFE_HOST.test(host)) {
    return "connect-src 'self'";
  }
  return `connect-src ${protocol}://${host}${PYODIDE_PATH}`;
}

/**
 * リクエストからヘッダの値を作る。
 * req.host は trust proxy の設定に従い、プロキシ背後では転送された公開ホスト名 (X-Forwarded-Host の先頭) になる
 */
export function workerCspHeaderForRequest(req: Request): string {
  return workerCspHeader(req.protocol, req.host);
}
