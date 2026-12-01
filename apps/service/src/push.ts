// スマホへの通知 (Web Push)。サーバーが判定して送るので、PC の管理アプリを閉じていても届く。
//
// 知らせること (中身は、件数や時間だけ。ニックネームなどの個人の情報は、通知に入れない):
//   - 新しい公開申請
//   - 試合の実行プログラムが止まったこと・戻ったこと (packages/ops の RunnerAlert)
//   - ランキングの公開・申請の受付が、期限の 1 日前になったこと (packages/ops の ExpiryAlert)
//
// 通知の鍵 (VAPID) は、最初に必要になったときに作って、データの置き場 (vapid.json) に保存する。
// 通知の宛先 (ブラウザが渡す URL と鍵) は、端末の台帳 (devices.json) にある。

import { ExpiryAlert, RunnerAlert } from '@league/ops';
import { createRequire } from 'node:module';
import type { AdminStatus } from '@league/invite';
import type { ApplyService } from './apply.js';
import type { DeviceRegistry } from './devices.js';
import type { FileStore, DeviceRecord } from './store.js';

// web-push は CommonJS。ESM の import の形 (既定・名前付き) は、実行環境 (tsx・vitest) によって解決が違うので、require で読む
const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');

export type PushTarget = NonNullable<DeviceRecord['push']>;

export interface PushPayload {
  title: string;
  body: string;
  /** 同じ tag の通知は、まとめて 1 つにする */
  tag: string;
  /** 通知を押したとき開く場所 */
  url: string;
}

/** 'gone': 宛先がもう使えない (端末側で通知を切った・アプリを消した)。台帳から外す */
export type PushResult = 'ok' | 'gone' | 'error';

export interface PushSender {
  /** ブラウザが購読の登録に使う、公開鍵 */
  readonly publicKey: string;
  send(target: PushTarget, payload: PushPayload, urgent: boolean): Promise<PushResult>;
}

/**
 * web-push で送る。subject (連絡先の URL か mailto:) は、通知の配信元 (Google・Apple など) に渡る。
 * 個人や組織を特定しないよう、既定は汎用の URL にする (連絡先を伝えたいときは、環境変数 LEAGUE_PUSH_SUBJECT で決める)。
 */
export function createWebPushSender(store: FileStore, subject: string): PushSender {
  let keys = store.loadVapid();
  if (!keys) {
    keys = webpush.generateVAPIDKeys();
    store.saveVapid(keys);
  }
  const vapid = { subject, publicKey: keys.publicKey, privateKey: keys.privateKey };
  return {
    publicKey: keys.publicKey,
    async send(target, payload, urgent) {
      try {
        await webpush.sendNotification(target, JSON.stringify(payload), {
          vapidDetails: vapid,
          TTL: urgent ? 3600 : 6 * 3600,
          urgency: urgent ? 'high' : 'normal',
          timeout: 10_000,
        });
        return 'ok';
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return 'gone';
        console.warn(`[push] 通知を送れませんでした (${String(status ?? (e as Error).message).slice(0, 100)})`);
        return 'error';
      }
    },
  };
}

export interface NotifierDeps {
  devices: DeviceRegistry;
  sender: PushSender;
  apply: ApplyService;
  now: () => number;
  /** いまの状況 (実行プログラムの最後の問い合わせ・期限) */
  status: () => AdminStatus;
}

const URL_HOME = '/manage/';

/** 通知を出す判定。check を、定期的に呼ぶ */
export class MobileNotifier {
  private seenApplications: Set<string>;
  private readonly runnerAlert: RunnerAlert;
  private readonly expiryAlert: ExpiryAlert;

  constructor(private readonly d: NotifierDeps) {
    // 起動の時点で確認待ちのものは、知らせない (再起動のたびに、同じ通知を送らないため)
    this.seenApplications = new Set(d.apply.list('pending').map((a) => a.id));
    this.runnerAlert = new RunnerAlert({
      onStale: (minutes) =>
        this.broadcast({ title: '実行プログラムが止まっています', body: `試合の実行プログラムから、${minutes} 分、問い合わせがありません`, tag: 'runner', url: URL_HOME }, true),
      onRecovered: () => this.broadcast({ title: '実行プログラムが戻りました', body: '試合が再開しています', tag: 'runner', url: URL_HOME }, false),
    });
    this.expiryAlert = new ExpiryAlert({
      onSoon: (key, hours) =>
        this.broadcast(
          {
            title: key === 'publicRanking' ? 'ランキングの公開が、もうすぐ終わります' : '公開申請の受付が、もうすぐ終わります',
            body: `あと約 ${hours} 時間です`,
            tag: `expiry-${key}`,
            url: URL_HOME,
          },
          false,
        ),
    });
  }

  /** 状況を見て、知らせることがあれば送る。送信は待たない (失敗は記録するだけ) */
  check(): void {
    const status = this.d.status();
    this.runnerAlert.update(status.runner, status.now);
    this.expiryAlert.update(status.expires, status.now);

    const pending = this.d.apply.list('pending');
    const fresh = pending.filter((a) => !this.seenApplications.has(a.id)).length;
    this.seenApplications = new Set(pending.map((a) => a.id));
    if (fresh > 0) {
      this.broadcast({ title: '新しい申請があります', body: `${fresh} 件の申請が届きました (確認待ち 合計 ${pending.length} 件)`, tag: 'applications', url: `${URL_HOME}#/applications` }, false);
    }
  }

  /** 登録済みの端末すべてに送る */
  private broadcast(payload: PushPayload, urgent: boolean): void {
    for (const { id, push } of this.d.devices.pushTargets()) void this.deliver(id, push, payload, urgent);
  }

  /** 1 台に試しの通知を送る (結果を返す)。設定の確認用 */
  async sendTest(deviceId: string): Promise<PushResult | 'not-subscribed'> {
    const target = this.d.devices.pushTargets().find((t) => t.id === deviceId);
    if (!target) return 'not-subscribed';
    return this.deliver(deviceId, target.push, { title: '通知のテスト', body: 'この端末に、通知が届いています', tag: 'test', url: URL_HOME }, false);
  }

  private async deliver(deviceId: string, target: PushTarget, payload: PushPayload, urgent: boolean): Promise<PushResult> {
    const r = await this.d.sender.send(target, payload, urgent);
    if (r === 'gone') this.d.devices.setPush(deviceId, null);
    return r;
  }
}
