// 実行プログラムの停止・復帰と、公開・受付の期限が近いことを、1 回ずつ知らせる決まり。Electron にも画面にも依存しない。
// 管理アプリ (画面のある PC) と、保守プログラム (常設の PC) の、どちらからも使う。

import { BACKUP_OLD_MS, isBackupOld, PC_STALE_MINUTES, waitText } from '@league/invite/client';

/**
 * 実行プログラム (試合をするマシン) が、止まったことと、戻ったことを、1 回ずつ知らせる。Electron に依存しない。
 *   - 最後に来た時刻 (lastSeenAt) が、staleMinutes より前になったら、止まったと知らせる
 *   - 戻ったら、戻ったと知らせる
 *   - まだ一度も通信がない (lastSeenAt が null。サーバーの再起動直後など) ときは、知らせない
 * 時間は、サーバーの時計 (status.now) で測る (管理アプリの PC の時計に頼らない)
 */
export class RunnerAlert {
  private stale = false;

  constructor(
    private readonly deps: { onStale: (minutes: number) => void; onRecovered: () => void },
    private readonly staleMinutes = PC_STALE_MINUTES,
  ) {}

  update(runner: { lastSeenAt: number | null }, serverNow: number): void {
    if (runner.lastSeenAt === null) return;
    const minutes = (serverNow - runner.lastSeenAt) / 60_000;
    if (!this.stale && minutes >= this.staleMinutes) {
      this.stale = true;
      this.deps.onStale(Math.floor(minutes));
    } else if (this.stale && minutes < this.staleMinutes) {
      this.stale = false;
      this.deps.onRecovered();
    }
  }

  /** つながりが切れたとき・設定を変えたとき。状態を忘れる (次の確認から、やり直す) */
  reset(): void {
    this.stale = false;
  }
}

/** 時間を決めて始めた、公開と受付 */
export type ExpiryKey = 'publicRanking' | 'join';

/**
 * 時間を決めて始めた、ランキングの公開と一般参加の受付が、期限の 1 日前になったときに、1 回ずつ知らせる。Electron に依存しない。
 *   - 期限が 1 日より先なのを見たあとで、1 日以内になったときに知らせる (期限ごとに 1 回。延ばして期限が変われば、また知らせる)
 *   - 始めたときに、すでに 1 日以内の短い時間 (数時間など) は、知らせない (始めた本人は、知っているので)
 *   - アプリを閉じていて、1 日前を過ぎたときは、知らせない (「ホーム」の画面に、あと何時間かが出る)
 * 時間は、サーバーの時計 (status.now) で測る
 */
export class ExpiryAlert {
  /** 期限が 1 日より先のとき、その期限 */
  private readonly far = new Map<ExpiryKey, number>();
  /** 知らせた期限 */
  private readonly notified = new Map<ExpiryKey, number>();

  constructor(
    private readonly deps: { onSoon: (key: ExpiryKey, hoursLeft: number) => void },
    private readonly leadMs = 24 * 3_600_000,
  ) {}

  update(expires: Record<ExpiryKey, number | null>, serverNow: number): void {
    for (const key of ['publicRanking', 'join'] as const) {
      const until = expires[key];
      if (until === null || until <= serverNow) {
        this.far.delete(key);
        continue;
      }
      const left = until - serverNow;
      if (left > this.leadMs) {
        this.far.set(key, until);
      } else if (this.far.get(key) === until && this.notified.get(key) !== until) {
        this.notified.set(key, until);
        this.deps.onSoon(key, Math.max(1, Math.ceil(left / 3_600_000)));
      }
    }
  }

  /** つながりが切れたとき・設定を変えたとき。状態を忘れる */
  reset(): void {
    this.far.clear();
    this.notified.clear();
  }
}

/** 知らせた時刻を覚えておく場所 (起動し直しても、同じことを何度も知らせないように) */
export interface AlertMemory {
  load(): number | null;
  save(at: number | null): void;
}

/** 試合をする PC を「動かせるときだけ」動かすときの、WaitingAlert が見る状況 (AdminStatus の一部) */
export interface WaitingInput {
  now: number;
  runner: { lastSeenAt: number | null };
  matches?: { state: string; waiting: number; longestWaitMs: number | null };
}

/**
 * 試合をする PC を、動かせるときだけ動かすとき: PC が止まっているあいだに、試合を待っている人がいることを知らせる。
 *   - 待っている人が出たときに 1 回、そのあとは、待っているあいだ 1 日 1 回まで。待っている人がいなくなったら、数え直す
 *   - PC が動いているとき・今日の上限に届いて、動かしても進まないときは、知らせない
 *   - サーバーの再起動のあとなどで、まだ PC の問い合わせがないときは、staleMinutes だけ待ってから、止まっているとみなす
 */
export class WaitingAlert {
  private unseenSince: number | null = null;

  constructor(
    private readonly deps: { onWaiting: (count: number, longestWaitMs: number) => void; memory: AlertMemory },
    private readonly repeatMs = 24 * 3_600_000,
    private readonly staleMinutes = PC_STALE_MINUTES,
  ) {}

  update(s: WaitingInput): void {
    if (s.runner.lastSeenAt !== null) this.unseenSince = null;
    else this.unseenSince ??= s.now;
    if (!s.matches) return; // 前の版のサーバー
    const last = this.deps.memory.load();
    if (s.matches.waiting === 0) {
      if (last !== null) this.deps.memory.save(null);
      return;
    }
    const off = s.now - (s.runner.lastSeenAt ?? this.unseenSince ?? s.now) >= this.staleMinutes * 60_000;
    if (!off || s.matches.state === 'capped') return;
    if (last !== null && s.now - last < this.repeatMs) return;
    this.deps.memory.save(s.now);
    this.deps.onWaiting(s.matches.waiting, s.matches.longestWaitMs ?? 0);
  }
}

/** 最後のバックアップから 7 日たったことを知らせる (そのあとも取られなければ、7 日ごと)。最後の時刻がわからなければ、知らせない */
export class BackupAgeAlert {
  constructor(private readonly deps: { onOld: (days: number) => void; memory: AlertMemory }) {}

  update(lastBackupAt: number | null | undefined, serverNow: number): void {
    if (typeof lastBackupAt !== 'number') return;
    const last = this.deps.memory.load();
    if (!isBackupOld(lastBackupAt, serverNow)) {
      if (last !== null) this.deps.memory.save(null);
      return;
    }
    if (last !== null && serverNow - last < BACKUP_OLD_MS) return;
    this.deps.memory.save(serverNow);
    this.deps.onOld(Math.floor((serverNow - lastBackupAt) / (24 * 3_600_000)));
  }
}

/** 試合を待っていることの文 (管理アプリとスマホで同じ文にする) */
export function waitingText(count: number, longestWaitMs: number): string {
  return `新しいプログラムが ${count} 件、試合を待っています (いちばん長い人で ${waitText(longestWaitMs)})`;
}
