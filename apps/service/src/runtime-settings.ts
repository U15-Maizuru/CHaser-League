// 管理アプリで、実行中に切り替える設定のうち、リーグの状態を変えないもの (期限つきの切り替え・試合の一時停止・お知らせ)。settings.json に保存し、再起動しても残す。
// HTTP にも、リーグ (League) にも依存しない。

import { UserError } from './errors.js';
import type { LeagueContact, MatchPc, WatchSettings } from '@league/invite';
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

/** 時間を決めて有効にするもの (ランキングの公開・一般参加の受付)。時間が来ると、自動で戻る */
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

/** 保守プログラムの、バックアップの間隔の上限 (時間。1 週間)・残す個数の上限 */
export const WATCH_HOURS_MAX = 168;
export const WATCH_KEEP_MAX = 200;

/** お知らせの文字数の上限 */
export const NOTICE_MAX = 200;

/** 連絡先の、項目ごとの文字数の上限 */
export const CONTACT_MAX = { operator: 60, email: 254, formUrl: 500 } as const;

/** 制御文字を除いて、前後の空白を落とす (1 行の項目) */
const oneLine = (v: string): string => v.replace(/[\x00-\x1F\x7F]/g, '').trim();

/**
 * 運営者の名前と連絡先を確かめて、空の項目を落とした形にする。全部空なら null。正しくなければ UserError。
 * 画面には文字として出す。メールは mailto:、フォームは https の URL だけをリンクにする
 */
export function cleanContact(input: unknown): LeagueContact | null {
  const v = (input ?? {}) as Partial<Record<keyof LeagueContact, unknown>>;
  const field = (key: keyof LeagueContact, what: string): string | undefined => {
    const raw = v[key];
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'string') throw new UserError(`${what}が正しくありません`);
    const clean = oneLine(raw);
    if ([...clean].length > CONTACT_MAX[key]) throw new UserError(`${what}は ${CONTACT_MAX[key]} 文字までにしてください`);
    return clean === '' ? undefined : clean;
  };
  const operator = field('operator', '運営者の名前');
  const email = field('email', 'メールアドレス');
  const formUrl = field('formUrl', 'フォームの URL');
  if (email !== undefined && !/^[^\s@<>"()\[\],;:]+@[^\s@<>"()\[\],;:]+\.[^\s@<>"()\[\],;:]+$/.test(email)) {
    throw new UserError('メールアドレスの形が正しくありません');
  }
  if (formUrl !== undefined) {
    let url: URL;
    try {
      url = new URL(formUrl);
    } catch {
      throw new UserError('フォームの URL の形が正しくありません');
    }
    if (url.protocol !== 'https:') throw new UserError('フォームの URL は、https:// で始まるものにしてください');
  }
  const contact: LeagueContact = {
    ...(operator !== undefined ? { operator } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(formUrl !== undefined ? { formUrl } : {}),
  };
  return Object.keys(contact).length === 0 ? null : contact;
}

/**
 * 試合の一時停止と、リーグの画面の上に出すお知らせと、保守プログラムの設定。settings.json に保存し、再起動しても残す。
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

  /** 試合をする PC の動かし方。既定は、いつも動かす */
  matchPc(): MatchPc {
    return this.store.loadSettings().matchPc ?? 'always';
  }

  /** 正しい値なら返す。正しくなければ UserError */
  static checkMatchPc(v: unknown): MatchPc {
    if (v !== 'always' && v !== 'whenever') throw new UserError('試合をする PC の動かし方の指定が正しくありません');
    return v;
  }

  setMatchPc(v: MatchPc): void {
    const saved: StoredSettings = { ...this.store.loadSettings() };
    if (v === 'whenever') saved.matchPc = v;
    else delete saved.matchPc;
    this.store.saveSettings(saved);
    console.log(`[league] 管理アプリで、試合をする PC を「${v === 'whenever' ? '動かせるときだけ' : 'いつも動かす'}」にしました`);
  }

  /** 最後に、完全バックアップを取った (か、バックアップから戻した) 時刻。わからなければ null */
  lastBackupAt(): number | null {
    return this.store.loadOpsState().lastBackupAt ?? null;
  }

  markBackup(at: number): void {
    this.store.saveOpsState({ lastBackupAt: at });
  }

  /** 管理アプリで決めた、保守プログラムの設定。まだ決めていなければ null (保守プログラムは、自分の既定値を使う) */
  watch(): WatchSettings | null {
    return this.store.loadSettings().watch ?? null;
  }

  /** 保守プログラムの設定を決める。値が正しくなければ UserError (何も変えない) */
  setWatch(input: unknown): WatchSettings {
    const v = (input ?? {}) as Partial<Record<keyof WatchSettings, unknown>>;
    const isInt = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
    if (!isInt(v.backupHours, 0, WATCH_HOURS_MAX)) throw new UserError(`バックアップの間隔は、0〜${WATCH_HOURS_MAX} 時間の整数にしてください (0 で、自動では取らない)`);
    if (!isInt(v.backupKeep, 1, WATCH_KEEP_MAX)) throw new UserError(`バックアップを残す個数は、1〜${WATCH_KEEP_MAX} の整数にしてください`);
    if (typeof v.autoRestore !== 'boolean') throw new UserError('自動で戻すかは、true か false で指定してください');
    const watch: WatchSettings = { backupHours: v.backupHours, backupKeep: v.backupKeep, autoRestore: v.autoRestore };
    this.store.saveSettings({ ...this.store.loadSettings(), watch });
    console.log(`[league] 管理アプリで、保守プログラムの設定を変えました (バックアップ ${watch.backupHours} 時間ごと・${watch.backupKeep} 個・自動で戻す: ${watch.autoRestore ? 'する' : 'しない'})`);
    return watch;
  }

  /** 「保護者・先生の方へ」に出す、運営者の名前と連絡先。決めていなければ null */
  contact(): LeagueContact | null {
    return this.store.loadSettings().contact ?? null;
  }

  /** 運営者の名前と連絡先を、まるごと置き換える (全部空なら消す)。値が正しくなければ UserError (何も変えない) */
  setContact(input: unknown): LeagueContact | null {
    const contact = cleanContact(input);
    const saved: StoredSettings = { ...this.store.loadSettings() };
    if (contact === null) delete saved.contact;
    else saved.contact = contact;
    this.store.saveSettings(saved);
    console.log(contact === null ? '[league] 管理アプリで、連絡先を消しました' : '[league] 管理アプリで、連絡先を変えました');
    return contact;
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
