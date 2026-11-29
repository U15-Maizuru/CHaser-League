// 管理アプリで、実行中に切り替える設定のうち、リーグの状態を変えないもの (期限つきの切り替え・試合の一時停止・お知らせ)。settings.json に保存し、再起動しても残す。
// HTTP にも、リーグ (League) にも依存しない。

import { UserError } from './errors.js';
import type { FileStore, Notice, StoredSettings } from './store.js';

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

/** お知らせの文字数の上限 */
export const NOTICE_MAX = 200;

/**
 * 試合の一時停止と、リーグの画面の上に出すお知らせ。settings.json に保存し、再起動しても残す。
 * (対戦から外すまでの日数は、リーグを変えるので LeagueService が扱う)
 */
export class Operations {
  private paused: boolean;
  private notice: Notice | null;

  constructor(
    private readonly store: FileStore,
    private readonly now: () => number,
  ) {
    const saved = store.loadSettings();
    this.paused = saved.paused === true;
    this.notice = saved.notice ?? null;
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** 試合を一時停止する (実行プログラムに、新しい試合を渡さない。進行中の試合は、最後まで受け付ける) / 再開する */
  setPaused(paused: unknown): void {
    if (typeof paused !== 'boolean') throw new UserError('一時停止するかどうかの指定が正しくありません');
    this.paused = paused;
    const saved: StoredSettings = { ...this.store.loadSettings() };
    if (paused) saved.paused = true;
    else delete saved.paused;
    this.store.saveSettings(saved);
    console.log(`[league] 管理アプリで、試合を${paused ? '一時停止' : '再開'}しました`);
  }

  /** いま出すお知らせ (期限が過ぎていれば null) */
  noticeNow(): Notice | null {
    const n = this.notice;
    return n !== null && (n.until === null || this.now() < n.until) ? n : null;
  }

  /**
   * お知らせを決める。text が空なら、消す。hours: 表示する時間 (1〜720)。省略すると、消すまで出す。
   * 画面には、文字として出す (HTML としては解釈しない)。値が正しくなければ UserError (何も変えない)
   */
  setNotice(text: unknown, hours?: unknown): void {
    if (typeof text !== 'string') throw new UserError('お知らせの文が正しくありません');
    const clean = text.replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '').replace(/\r\n?/g, '\n').trim();
    if ([...clean].length > NOTICE_MAX) throw new UserError(`お知らせは ${NOTICE_MAX} 文字までにしてください`);
    if (hours !== undefined && (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > TIMED_HOURS_MAX)) {
      throw new UserError(`お知らせを出す時間は、1〜${TIMED_HOURS_MAX} 時間の整数にしてください`);
    }
    const saved: StoredSettings = { ...this.store.loadSettings() };
    if (clean === '') {
      this.notice = null;
      delete saved.notice;
    } else {
      this.notice = { text: clean, until: hours === undefined ? null : this.now() + hours * HOUR_MS };
      saved.notice = this.notice;
    }
    this.store.saveSettings(saved);
    console.log(clean === '' ? '[league] 管理アプリで、お知らせを消しました' : '[league] 管理アプリで、お知らせを出しました');
  }
}
