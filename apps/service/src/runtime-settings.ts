// 管理アプリで、実行中に切り替える設定のうち、時間だけで決まるもの。settings.json に保存し、再起動しても残す。
// HTTP にも、リーグ (League) にも依存しない。

import { UserError } from './errors.js';
import type { FileStore, StoredSettings } from './store.js';

/** 時間を決めて有効にできる最長の時間 (30 日)。つけっぱなしを防ぐため、期限つきでしか有効にできない (期限の 1 日前に、管理アプリが知らせる) */
export const TIMED_HOURS_MAX = 720;

const HOUR_MS = 3_600_000;

/** 時間を決めて有効にするものの状態 */
export interface TimedState {
  /** 環境変数で、常に有効 (管理アプリでは止められない) */
  always: boolean;
  /** 管理アプリで決めた期限 (ms)。有効でなければ null */
  until: number | null;
  /** いま有効か */
  active: boolean;
}

/** 時間を決めて有効にするもの (ランキングの公開・公開申請の受付)。時間が来ると、自動で戻る */
export class TimedSwitch {
  private until: number | null;

  constructor(
    private readonly store: FileStore,
    private readonly key: 'publicRankingUntil' | 'applyOpenUntil',
    private readonly now: () => number,
    /** 環境変数で、常に有効にしているか */
    private readonly always: boolean,
    /** ログに出す名前 */
    private readonly label: string,
  ) {
    this.until = store.loadSettings()[key] ?? null;
  }

  /** 有効にする時間 (1〜720 時間、0 で、すぐにやめる) の確認。正しければ、その値を返す */
  static checkHours(hours: unknown, what: string): number {
    if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 0 || hours > TIMED_HOURS_MAX) {
      throw new UserError(`${what}時間は、1〜${TIMED_HOURS_MAX} 時間の整数にしてください (0 で、すぐにやめる)`);
    }
    return hours;
  }

  get active(): boolean {
    return this.always || (this.until !== null && this.now() < this.until);
  }

  state(): TimedState {
    return { always: this.always, until: this.until !== null && this.now() < this.until ? this.until : null, active: this.active };
  }

  /** 時間を決めて、有効にする。0 で、すぐにやめる (呼ぶ前に checkHours で確かめておく) */
  setHours(hours: number): void {
    const saved: StoredSettings = { ...this.store.loadSettings() };
    if (hours === 0) {
      this.until = null;
      delete saved[this.key];
      console.log(`[league] 管理アプリで、${this.label}をやめました`);
    } else {
      this.until = this.now() + hours * HOUR_MS;
      saved[this.key] = this.until;
      console.log(`[league] 管理アプリで、${this.label}を ${hours} 時間、始めました (${new Date(this.until).toISOString()} まで)`);
    }
    this.store.saveSettings(saved);
  }
}
