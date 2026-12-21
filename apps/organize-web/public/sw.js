// 主催者の画面の Service Worker。通知 (Web Push) を出すことと、押したら主催者の画面を開くことだけをする。
// 要求を横取りする仕組み (fetch のハンドラ) も、画面の控え (キャッシュ) も置かない (主催者の情報を、端末に残さないため)。
// 通知から開いたあとも、いつもどおりパスキーでログインする。通知の中身は、サーバー (apps/service/src/organizer-notifier.ts) が決める: { title, body, tag, url }

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'CHaser リーグ 主催者';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      icon: '/organize/icons/icon-192.png',
      data: { url: typeof data.url === 'string' && data.url.startsWith('/organize/') ? data.url : '/organize/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/organize/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      for (const client of list) {
        if (new URL(client.url).pathname.startsWith('/organize/')) {
          await client.focus();
          return;
        }
      }
      await self.clients.openWindow(url);
    }),
  );
});
