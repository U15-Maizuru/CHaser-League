// 通知 (Web Push) の登録。スマホの管理画面 (apps/manage-web/src/push.ts) と同じ形。
// Service Worker (public/sw.js) は、通知を出して、押したら主催者の画面を開くだけ。iPhone は、ホーム画面に追加した画面でないと使えない。

import { api } from './api';

export type PushSupport = 'ok' | 'ios-needs-install' | 'unsupported';

export function pushSupport(): PushSupport {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent) && !standalone) return 'ios-needs-install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'ok' : 'unsupported';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** この端末で通知を受け取る。許可されなければ Error */
export async function enablePush(vapidPublicKey: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('通知が許可されませんでした。ブラウザの設定で、このサイトの通知を許可してください');
  const reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) }));
  await api.pushSubscribe(sub.toJSON());
}

/** この端末の通知を止める */
export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
  const sub = await reg?.pushManager.getSubscription();
  await api.pushUnsubscribe(sub?.endpoint);
  await sub?.unsubscribe();
}
