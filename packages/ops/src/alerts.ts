// 実行プログラムの停止・復帰と、公開・受付の期限が近いことを、1 回ずつ知らせる決まり。Electron にも画面にも依存しない。
// 管理アプリ (画面のある PC) と、保守プログラム (常設の PC) の、どちらからも使う。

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
    private readonly staleMinutes = 10,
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
export type ExpiryKey = 'publicRanking' | 'apply';

/**
 * 時間を決めて始めた、ランキングの公開と公開申請の受付が、期限の 1 日前になったときに、1 回ずつ知らせる。Electron に依存しない。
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
    for (const key of ['publicRanking', 'apply'] as const) {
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
