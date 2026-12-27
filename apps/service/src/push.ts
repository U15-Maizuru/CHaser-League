// スマホへの通知 (Web Push)。サーバーが判定して送るので、PC の管理アプリを閉じていても届く。
//
// 知らせること (中身は、件数や時間だけ。ニックネームなどの個人の情報は、通知に入れない):
//   - 強い警告が出て、試合を止めた人 (許可待ち)
//   - 試合の実行プログラムが止まったこと・戻ったこと (packages/ops の RunnerAlert)
//     試合をする PC を「動かせるときだけ」動かす設定なら、代わりに、試合を待っている人がいること (WaitingAlert)
//   - 最後のバックアップから 7 日たったこと (BackupAgeAlert)
//   - ランキングの公開・申請の受付が、期限の 1 日前になったこと (packages/ops の ExpiryAlert)
//
// 通知の鍵 (VAPID) は、最初に必要になったときに作って、データの置き場 (vapid.json) に保存する。
// 通知の宛先 (ブラウザが渡す URL と鍵) は、端末の台帳 (devices.json) にある。

import { BackupAgeAlert, ExpiryAlert, RunnerAlert, WaitingAlert, waitingText, type AlertMemory } from '@league/ops';
import { createRequire } from 'node:module';
import type { AdminStatus, ReviewCause } from '@league/invite';
import type { ServerLedger } from './server-ledger.js';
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
  ledger: ServerLedger;
  /** 知らせた時刻の覚え書きを置く */
  store: FileStore;
  now: () => number;
  /** いまの状況 (実行プログラムの最後の問い合わせ・期限) */
  status: () => AdminStatus;
}

const URL_HOME = '/manage/';

/** 通知を出す判定。check を、定期的に呼ぶ */
export class MobileNotifier {
  /** 知らせた許可待ち (通し番号と、許可待ちになった時刻) */
  private seenReviews: Set<string>;
  private readonly runnerAlert: RunnerAlert;
  private readonly expiryAlert: ExpiryAlert;
  private readonly waitingAlert: WaitingAlert;
  private readonly backupAlert: BackupAgeAlert;

  constructor(private readonly d: NotifierDeps) {
    // 起動の時点で確認待ちのものは、知らせない (再起動のたびに、同じ通知を送らないため)
    this.seenReviews = this.reviewKeys().keys;
    this.runnerAlert = new RunnerAlert({
      onStale: (minutes) => this.broadcast({ title: '実行プログラムが止まっています', body: `試合の実行プログラムから、${minutes} 分、問い合わせがありません`, tag: 'runner', url: URL_HOME }, true),
      onRecovered: () => this.broadcast({ title: '実行プログラムが戻りました', body: '試合が再開しています', tag: 'runner', url: URL_HOME }, false),
    });
    const memory = (key: 'waitingNotifiedAt' | 'backupAgeNotifiedAt'): AlertMemory => ({
      load: () => this.d.store.loadOpsState()[key] ?? null,
      save: (at) => this.d.store.saveOpsState({ [key]: at }),
    });
    this.waitingAlert = new WaitingAlert({
      onWaiting: (count, ms) => this.broadcast({ title: '試合を待っています', body: waitingText(count, ms), tag: 'waiting', url: URL_HOME }, false),
      memory: memory('waitingNotifiedAt'),
    });
    this.backupAlert = new BackupAgeAlert({
      onOld: (days) => this.broadcast({ title: 'バックアップが古くなっています', body: `最後のバックアップから ${days} 日たちました`, tag: 'backup-age', url: URL_HOME }, false),
      memory: memory('backupAgeNotifiedAt'),
    });
    this.expiryAlert = new ExpiryAlert({
      onSoon: (key, hours) =>
        this.broadcast(
          {
            title: key === 'publicRanking' ? 'ランキングの公開が、もうすぐ終わります' : '参加の受付が、もうすぐ終わります',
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
    if (status.matchPc === 'whenever') {
      this.runnerAlert.reset(); // PC を切ってあるのは、ふつうのこと
      this.waitingAlert.update(status);
    } else {
      this.runnerAlert.update(status.runner, status.now);
    }
    this.backupAlert.update(status.lastBackupAt, status.now);
    this.expiryAlert.update(status.expires, status.now);

    // 強い警告で、新しく試合を止めた人。通知には数だけを入れる (呼び名やプログラムの中身は、画面で見る)。
    // 一般参加で入った人は、知らせない (条件を満たせば自動で許可されるので、管理者が見なくてよい)
    const { keys, causes } = this.reviewKeys();
    let warned = 0;
    for (const [key, cause] of causes) {
      if (this.seenReviews.has(key)) continue;
      if (cause === 'warning') warned += 1;
    }
    this.seenReviews = keys;
    const url = `${URL_HOME}#/reviews`;
    if (warned > 0) {
      const waiting = [...causes.values()].filter((c) => c !== 'join').length;
      this.broadcast({ title: '強い警告が出たプログラムがあります', body: `${warned} 人の試合を止めました (対戦の許可待ち 合計 ${waiting} 人)`, tag: 'review-warning', url }, true);
    }
  }

  /** 許可待ちの人を見分ける鍵 (同じ人が、許可のあとでまた許可待ちになったり、一般参加の許可待ちから止める側に変わったりしたら、別のものとして数える) */
  private reviewKeys(): { keys: Set<string>; causes: Map<string, ReviewCause> } {
    const causes = new Map(this.d.ledger.reviewEntries().map((e) => [`${e.serial}@${e.review!.since}@${e.review!.cause}`, e.review!.cause] as const));
    return { keys: new Set(causes.keys()), causes };
  }

  /** 管理者のスマホ (登録済みの端末すべて) に送る。主催者の仕組みからの知らせ (主催者の登録・講座の承認待ち・上限の 8 割) に使う */
  notifyAdmins(payload: PushPayload, urgent: boolean): void {
    this.broadcast(payload, urgent);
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
