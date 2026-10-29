// オフラインで使えるようにする Service Worker (ビルドのときに vite.config の pwa プラグインが、保存するファイルの一覧と版を埋める)。
//
// - 画面のファイル (HTML・JS・CSS・画像・音) と Python の実行環境 (Pyodide) を、最初の読み込みのあとに保存する。
//   Pyodide は大きい (約 14MB) ので、保存に失敗しても全体は止めず、あとから使ったときに保存する。
// - ページの移動 (/learn など) は、ネットワークを先に試し、つながらなければ保存した index.html を返す (SPA)。
// - ファイルは保存したものを先に返す。ビルドごとに名前が変わるので古い版が残る心配はなく、版が変わったら古い保存は消す。
// - 対戦・API・Socket.io は触らない (オフラインでは、ひとりで練習するところまで)。

const VERSION = '__VERSION__';
const CORE = `blockly-chaser-core-${VERSION}`;
const RUNTIME = `blockly-chaser-runtime-${VERSION}`;
const PRECACHE = __PRECACHE__; // { core: string[], optional: string[] }

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const core = await caches.open(CORE);
      await core.addAll(PRECACHE.core);
      // 大きいファイルは、失敗しても先へ進む
      await Promise.allSettled(PRECACHE.optional.map((url) => core.add(url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('blockly-chaser-') && key !== CORE && key !== RUNTIME) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

const BYPASS = [/^\/api\//, /^\/socket\.io\//];

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || BYPASS.some((re) => re.test(url.pathname))) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(req);
        } catch {
          return (await caches.match('/index.html')) ?? (await caches.match('/')) ?? Response.error();
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      // 取れたものは、次から使えるように保存する (サーバーの曲 /bgm/ など)
      if (res.ok && res.type === 'basic') (await caches.open(RUNTIME)).put(req, res.clone());
      return res;
    })(),
  );
});
