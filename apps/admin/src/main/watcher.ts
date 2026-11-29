// 確認待ちの申請の件数を、決まった間隔で見に行き、増えたら知らせる。Electron に依存しない (テストできる)。
//
// 通知の決まり:
//   - 最初の確認で 1 件以上あれば、1 回知らせる (アプリを開いたとき、たまっている申請に気づけるように)
//   - そのあとは、前に知らせた件数より増えたときだけ知らせる (同じ件数で何度も知らせない)
//   - 件数が減ったら (承認・却下した)、その件数を新しい基準にする。次に増えたら、また知らせる
//   - つながらないときは、1 回だけ知らせる。つながり直したら、それも 1 回だけ知らせる

export interface WatcherDeps {
  /** 確認待ちの件数を取る。設定がなくて確認できないときは null。つながらないときは例外 */
  check: () => Promise<number | null>;
  /** 確認のたびに、件数 (取れなかったときは null) を知らせる (画面の表示・トレイ用) */
  onCount: (count: number | null) => void;
  /** 新しい申請があるとき */
  onNotify: (count: number) => void;
  /** つながらなくなったとき (メッセージ)。つながり直したとき (null) */
  onError: (message: string | null) => void;
  /** テスト用: タイマーの差し替え */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class PendingWatcher {
  private handle: unknown = null;
  private minutes = 1;
  private notifyEnabled = true;
  private running = false;
  private started = false;
  /** 最後に知らせた (または、減って基準にした) 件数。null: まだ確認していない */
  private baseline: number | null = null;
  private failing = false;

  private readonly deps: WatcherDeps;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(deps: WatcherDeps) {
    this.deps = deps;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** 始める (または、設定を変えて、やり直す)。すぐに 1 回確認して、そのあとは間隔ごとに確認する */
  start(minutes: number, notify: boolean): void {
    this.stop();
    this.minutes = Math.max(1, minutes);
    this.notifyEnabled = notify;
    this.started = true;
    void this.checkNow();
  }

  stop(): void {
    this.started = false;
    if (this.handle !== null) this.clearTimer(this.handle);
    this.handle = null;
  }

  /** 今すぐ確認する。確認中なら何もしない。終わったら、次の確認を予約し直す */
  async checkNow(): Promise<void> {
    if (this.running) return;
    this.running = true;
    if (this.handle !== null) {
      this.clearTimer(this.handle);
      this.handle = null;
    }
    try {
      const count = await this.deps.check();
      if (count === null) {
        this.deps.onCount(null);
        return;
      }
      if (this.failing) {
        this.failing = false;
        this.deps.onError(null);
      }
      this.deps.onCount(count);
      if (this.baseline === null || count > this.baseline) {
        if (count > 0 && this.notifyEnabled) this.deps.onNotify(count);
        this.baseline = count;
      } else if (count < this.baseline) {
        this.baseline = count;
      }
    } catch (e) {
      this.deps.onCount(null);
      if (!this.failing) {
        this.failing = true;
        this.deps.onError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      this.running = false;
      if (this.started) this.handle = this.setTimer(() => void this.checkNow(), this.minutes * 60_000);
    }
  }
}
