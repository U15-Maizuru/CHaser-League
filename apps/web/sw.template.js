// オフラインで使えるようにする Service Worker (ビルドのときに vite.config の pwa プラグインが、保存するファイルの一覧と版を埋める)。
//
// サーバーが送る量を小さくするため (公開しているサーバーには、月ごとの通信量の上限がある):
// - 画面のファイル (HTML・JS・CSS・画像・音。約 4MB) だけを、最初の読み込みのあとに保存する。
//   画面が新しくなったときは、中身が前と同じファイルは、前の保存から写す (送り直さない)。
// - 大きいファイル (Python の実行環境 約 14MB・漢字の読みの辞書 約 17MB) は、先に取らない。使ったときに保存する。
//   保存先は画面とは別にし、中身が変わらないかぎり、画面が新しくなっても使い続ける。
//   つまり、オフラインで Python を使うには、その端末で一度、つながっているときに Python を使っておく。
//
// - ページの移動 (/learn など) は、ネットワークを先に試し、つながらなければ保存した index.html を返す (SPA)。
// - ファイルは保存したものを先に返す。ビルドごとに名前が変わるので古い版が残る心配はなく、版が変わったら古い保存は消す。
// - 対戦・API・Socket.io は触らない (オフラインでは、ひとりで練習するところまで)。

const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__; // { core: { path: 中身の印 }, heavyVersion: string, heavy: { path: 大きさ (バイト) } }
const PREFIX = 'blockly-chaser-';
const CORE = `${PREFIX}core-${VERSION}`;
const RUNTIME = `${PREFIX}runtime-${VERSION}`;
const HEAVY = `${PREFIX}heavy-${PRECACHE.heavyVersion}`;
const FONTS = `${PREFIX}fonts`; // 名前に中身の印が入っているので、版が変わっても使える
/** 保存した画面のファイルの、中身の印の一覧を入れておく場所 (実際のページではない) */
const MANIFEST = '/__precache.json';

const isFont = (path) => /\.woff2?$/.test(path);
/** ビルドが、名前に中身の印を付けたファイル (中身が変われば、名前も変わる) */
const isHashed = (path) => path.startsWith('/assets/');

/** 前の版の保存から、中身が同じファイルを探す。なければ undefined */
async function fromOldCore(path, mark) {
  for (const key of await caches.keys()) {
    if (!key.startsWith(`${PREFIX}core-`) || key === CORE) continue;
    const old = await caches.open(key);
    if (!isHashed(path)) {
      const marks = await old.match(MANIFEST).then((r) => (r ? r.json() : {})).catch(() => ({}));
      if (marks[path] !== mark) continue;
    }
    const hit = await old.match(path);
    if (hit) return hit;
  }
  return undefined;
}

async function installCore() {
  const core = await caches.open(CORE);
  await Promise.all(
    Object.entries(PRECACHE.core).map(async ([path, mark]) => {
      const old = await fromOldCore(path, mark);
      if (old) return core.put(path, old);
      const res = await fetch(path, { cache: isHashed(path) ? 'default' : 'no-cache' });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return core.put(path, res);
    }),
  );
  await core.put(MANIFEST, new Response(JSON.stringify(PRECACHE.core), { headers: { 'Content-Type': 'application/json' } }));
}

/** 前の作りでは、大きいファイルも画面と一緒に保存していた。残っていれば引き継ぐ (大きさが違えば、別の版なので使わない) */
async function adoptHeavy() {
  for (const key of await caches.keys()) {
    if (!key.startsWith(`${PREFIX}core-`) || key === CORE) continue;
    const old = await caches.open(key);
    for (const [path, size] of Object.entries(PRECACHE.heavy)) {
      const hit = await old.match(path);
      if (!hit) continue;
      const heavy = await caches.open(HEAVY);
      if (await heavy.match(path)) continue;
      if ((await hit.clone().blob()).size === size) await heavy.put(path, hit);
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(installCore().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await adoptHeavy().catch(() => undefined); // 引き継げなくても、使うときに取り直す
      const keep = [CORE, RUNTIME, HEAVY, FONTS];
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && !keep.includes(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// 画面から: 使った大きいファイルを保存しておく。はじめて開いたときは、Service Worker が働く前に読み込んだものがあり、
// それは下の fetch を通らないため (ブラウザが持っていれば、中身は送り直されない)
self.addEventListener('message', (event) => {
  const dir = event.data && event.data.type === 'keep' ? event.data.dir : null;
  if (typeof dir !== 'string') return;
  event.waitUntil(
    (async () => {
      const heavy = await caches.open(HEAVY);
      for (const path of Object.keys(PRECACHE.heavy)) {
        if (path.startsWith(dir) && !(await heavy.match(path))) await heavy.add(path);
      }
    })().catch(() => undefined),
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
      // 取れたものは、次から使えるように保存する (Python の実行環境・フォント・サーバーの曲 /bgm/ など)
      if (res.ok && res.type === 'basic') {
        const name = url.pathname in PRECACHE.heavy ? HEAVY : isFont(url.pathname) ? FONTS : RUNTIME;
        const copy = res.clone();
        event.waitUntil(
          caches
            .open(name)
            .then((c) => c.put(req, copy))
            .catch(() => undefined), // 容量が足りないなどで保存できなくても、表示は続ける
        );
      }
      return res;
    })(),
  );
});
