// 主催者のスマホへの通知 (Web Push。計画 9.1)。サーバーが 30 秒ごとに判定して送る。
//
//   - 新しい名前の申請 (まとめて、1 時間に 1 回まで)
//   - 講座の承認 (G2。承認したときに、すぐ)
//   - 発行の上限の 8 割 (管理者にも)
//   - 資格の期限の 1 週間前
//   - (管理者へ) 主催者の発行とコードの再表示の、1 日 1 回のまとめ (日本時間の日が変わってから最初の判定で)
//
// 通知の文には、名前や、件数より細かいことは入れない (先生のスマホのロック画面は、子どもに見えることがある)。
// 鍵 (VAPID) は、管理者のスマホの通知と同じものを使う (push.ts)。宛先は、主催者ごとに organizers.json に持つ。

import type { OrganizerOps } from './organizer-ops.js';
import type { OrganizerRecord, OrganizerRegistry } from './organizers.js';
import type { PushPayload, PushSender } from './push.js';

export const NAME_NOTICE_INTERVAL_MS = 3_600_000;
export const EXPIRY_NOTICE_MS = 7 * 86_400_000;
export const CAP_WARN_RATIO = 0.8;
const URL_HOME = '/organize/';
const DAY_MS = 86_400_000;
/** 日本時間の日 (日をまたいだかを見るため) */
const jstDay = (ms: number): number => Math.floor((ms + 9 * 3_600_000) / DAY_MS);

export interface OrganizerNotifierDeps {
  registry: OrganizerRegistry;
  ops: OrganizerOps;
  sender: PushSender;
  now: () => number;
  /** 管理者のスマホへ (push.ts の MobileNotifier) */
  notifyAdmins: (payload: PushPayload, urgent: boolean) => void;
}

export class OrganizerNotifier {
  constructor(private readonly d: OrganizerNotifierDeps) {}

  /** 状況を見て、知らせることがあれば送る。送信は待たない */
  check(): void {
    const { registry, ops } = this.d;
    const now = this.d.now();
    this.digest(now);
    for (const o of registry.all()) {
      if (!registry.isWorking(o)) continue;
      // 発行の上限の 8 割 (主催者と管理者)。下回ったら、また知らせられるようにする
      const active = ops.activeCount(o);
      const near = o.settings.issueCap > 0 && active >= Math.ceil(o.settings.issueCap * CAP_WARN_RATIO);
      if (near && !o.notified?.capWarn) {
        registry.setNotified(o.id, (n) => (n.capWarn = true));
        this.send(o, { title: '発行の上限に近づいています', body: `発行できる人数の上限 ${o.settings.issueCap} 人のうち、${active} 人になりました`, tag: 'organizer-cap', url: URL_HOME });
        this.d.notifyAdmins({ title: '主催者の発行が上限に近づいています', body: `主催者「${o.name}」が、上限 ${o.settings.issueCap} 人のうち ${active} 人を発行しています`, tag: `organizer-cap-${o.id}`, url: '/manage/' }, false);
      } else if (!near && o.notified?.capWarn) {
        registry.setNotified(o.id, (n) => delete n.capWarn);
      }
      if (o.push.length === 0) continue;
      // 資格の期限の 1 週間前 (1 回)
      if (o.expiresAt - now <= EXPIRY_NOTICE_MS && !o.notified?.expiryWarn) {
        registry.setNotified(o.id, (n) => (n.expiryWarn = true));
        const days = Math.max(1, Math.ceil((o.expiresAt - now) / 86_400_000));
        this.send(o, { title: '主催者の資格の期限が近づいています', body: `あと約 ${days} 日です。続けるときは、管理者に連絡してください`, tag: 'organizer-expiry', url: URL_HOME });
      }
      // 名前の申請 (件数だけ。増えたときに、1 時間に 1 回まで)
      const count = ops.nameRequestCount(o);
      const last = o.notified?.nameCount ?? 0;
      if (count > last && now - (o.notified?.nameAt ?? 0) >= NAME_NOTICE_INTERVAL_MS) {
        registry.setNotified(o.id, (n) => {
          n.nameAt = now;
          n.nameCount = count;
        });
        this.send(o, { title: '名前の申請があります', body: `名前の申請が ${count} 件あります`, tag: 'organizer-names', url: URL_HOME });
      } else if (count < last) {
        registry.setNotified(o.id, (n) => (n.nameCount = count));
      }
    }
  }

  /**
   * 管理者へ: 前のまとめのあとに、主催者が発行した人数と、コードを再表示した回数 (日本時間で 1 日 1 回)。
   * はじめて見る主催者は、いまから数え始める (それまでの記録はまとめない)
   */
  private digest(now: number): void {
    const { registry } = this.d;
    const day = jstDay(now);
    let issued = 0;
    let shown = 0;
    let organizers = 0;
    for (const o of registry.all()) {
      const n = o.notified ?? {};
      if (n.digestDay === day) continue;
      const since = n.digestAt;
      registry.setNotified(o.id, (x) => {
        x.digestDay = day;
        x.digestAt = now;
      });
      if (since === undefined) continue;
      let mine = 0;
      for (const e of registry.audit(5000, o.id)) {
        if (e.at <= since) break; // 新しい順
        if (e.at > now) continue;
        if (e.action === 'issue') {
          const k = Number(e.detail);
          issued += Number.isInteger(k) ? k : 0;
          mine++;
        } else if (e.action === 'code-show') {
          shown++;
          mine++;
        }
      }
      if (mine > 0) organizers++;
    }
    if (issued + shown > 0) {
      this.d.notifyAdmins({ title: '主催者の発行と再表示 (1 日のまとめ)', body: `主催者 ${organizers} 人が、${issued} 人ぶん発行し、コードを ${shown} 回再表示しました`, tag: 'organizer-digest', url: '/manage/' }, false);
    }
  }

  /** 講座 (G2) が承認されたことを知らせる */
  groupApproved(o: OrganizerRecord): void {
    this.send(o, { title: '講座が承認されました', body: '新しい講座が承認されました。参加コードを発行できます', tag: 'organizer-approved', url: URL_HOME });
  }

  private send(o: OrganizerRecord, payload: PushPayload): void {
    for (const target of o.push) {
      void this.d.sender.send(target, payload, false).then((r) => {
        if (r === 'gone') this.d.registry.dropPushEndpoint(target.endpoint);
      });
    }
  }
}
