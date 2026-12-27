/**
 * 使った大きいファイル (Python の実行環境・漢字の読みの辞書) を、次はオフラインでも使えるように、Service Worker に保存してもらう。
 * 保存の中身は sw.template.js。Service Worker がないとき (開発サーバー・http の LAN など) は、何もしない。
 */
export function keepOffline(dir: '/pyodide/' | '/kuromoji/'): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: 'keep', dir })).catch(() => undefined);
}
