// 管理アプリの通信 (fetch) を、OS のプロキシ設定に従わせる。Electron に依存しない形で、差し替えられるようにしてある。
//
// Electron のメインプロセスの `fetch` は、Node の fetch で、OS (Windows) のプロキシ設定も PAC も使わない。
// 学校などの、プロキシが要る環境でつながるように、Chromium の通信 (`net.fetch`) を使う。

/** Electron の net.fetch と、同じ形のもの (テストで差し替える) */
export type NetFetch = (input: string | Request, init?: RequestInit) => Promise<Response>;

/** fetch の入力 (文字列・URL・Request) を、net.fetch が受け取る形 (文字列か Request) にそろえる */
function toNetInput(input: string | URL | Request): string | Request {
  return input instanceof URL ? input.href : input;
}

/** net.fetch を、標準の fetch の形で包む。通信は、Chromium の通信の層を通る (OS のプロキシ設定・PAC に従う) */
export function proxyAwareFetch(netFetch: NetFetch): typeof fetch {
  return (input, init) => netFetch(toNetInput(input), init);
}
