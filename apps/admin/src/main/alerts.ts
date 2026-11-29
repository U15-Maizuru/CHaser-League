// 実行プログラムの停止・復帰を、1 回ずつ知らせる決まり。Electron にも画面にも依存しない (テストできる)。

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

