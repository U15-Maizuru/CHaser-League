// Windows のプロキシ設定 (自動構成スクリプト PAC を含む) を、子プロセス (Node 20) が使える形 (環境変数 HTTPS_PROXY) にする。
// Electron に依存しない (解決は resolve で受け取る) ので、テストできる。
//
// 子プロセスの Node は、OS のプロキシ設定を見ない。そこで、メインが、Chromium の機能 (session.resolveProxy) で、
// 接続先ごとのプロキシを解決して、環境変数で渡す。子プロセス側は、src/engine/proxy.ts が、その環境変数に従う。

export interface ProxyChoice {
  /** 子プロセスに渡す HTTPS_PROXY の値 (プロキシを通さないなら null) */
  url: string | null;
  /** 記録に出す説明 (合言葉やユーザー名は含まない) */
  note: string;
}

/**
 * Chromium の resolveProxy の答え (例: "PROXY proxy.example.jp:8080; DIRECT"、"DIRECT"、"HTTPS p:443"、"SOCKS5 p:1080") から、
 * 使えるものを選ぶ。上から順に見て、最初に使えるものにする。
 *   DIRECT                直接つなぐ (プロキシなし)
 *   PROXY / HTTP host:port   http のプロキシ
 *   HTTPS host:port          https のプロキシ
 *   SOCKS 系                使えない (飛ばして、次を見る)
 */
export function parseProxyList(list: string): ProxyChoice {
  const skipped: string[] = [];
  for (const raw of list.split(';')) {
    const entry = raw.trim();
    if (!entry) continue;
    const tokens = entry.split(/\s+/);
    const [kind = '', hostPort = ''] = tokens;
    const type = kind.toUpperCase();
    if (type === 'DIRECT') return { url: null, note: skipped.length ? `直接つなぎます (${skipped.join('・')} は使えません)` : '直接つなぎます (プロキシなし)' };
    if ((type === 'PROXY' || type === 'HTTP' || type === 'HTTPS') && tokens.length === 2 && /^[^\s/@:]+(:\d{1,5})?$/.test(hostPort)) {
      return { url: `${type === 'HTTPS' ? 'https' : 'http'}://${hostPort}`, note: `プロキシ ${hostPort} を通します` };
    }
    skipped.push(type.startsWith('SOCKS') ? `${type} (非対応)` : entry);
  }
  return { url: null, note: skipped.length ? `使えるプロキシがないので、直接つなぎます (${skipped.join('・')})` : '直接つなぎます (プロキシなし)' };
}

/** 環境変数にすでにプロキシがあるか (あれば、それを優先して、Windows の設定は使わない) */
export function hasProxyEnv(env: Record<string, string | undefined>): boolean {
  return Boolean(env.HTTPS_PROXY || env.https_proxy);
}

/**
 * 子プロセスに足す環境変数を決める。環境変数 HTTPS_PROXY が、すでに決めてあれば、それに従う (何も足さない)。
 * resolve が失敗したら、直接つなぐ (プロキシを使えないだけで、動かせなくはしない)。
 */
export async function proxyEnvFor(
  serverUrl: string,
  resolve: (url: string) => Promise<string>,
  env: Record<string, string | undefined> = {},
): Promise<{ env: Record<string, string>; note: string }> {
  if (hasProxyEnv(env)) return { env: {}, note: '環境変数 HTTPS_PROXY に従います' };
  let list: string;
  try {
    list = await resolve(serverUrl);
  } catch (e) {
    return { env: {}, note: `プロキシの設定を読めませんでした。直接つなぎます (${e instanceof Error ? e.message : String(e)})` };
  }
  const choice = parseProxyList(list);
  return { env: choice.url ? { HTTPS_PROXY: choice.url, HTTP_PROXY: choice.url } : {}, note: choice.note };
}
