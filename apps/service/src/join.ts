// 一般参加: 受付を開いているあいだ、だれでも、「作る」の「リーグにエントリー」→「戦わせる」で、その場で参加できる。
// HTTP には依存しない (routes-league.ts がつなぐ)。
//
//   参加 (join) … 一般参加のグループに、仮ID (呼び名で見える) の項目を 1 つ作る。参加コードを返す (別の端末で続けるときに使う)。
//                 はじめは確かめ待ち (組み込みの AI とだけ、少なめに対戦し、順位表にのらない)。条件を満たすと、自動で OK になる (reviews.ts)
//   上限        … 新しく入れるのは、全体で 1 日 joinMaxPerDay 人まで。IP ごとの上限は、ルーターのゆるい連打止めだけ
//                 (学校などでは、教室の全員が同じ IP に見えるので、IP では絞らない)
//   一時停止    … 一般参加の人に強い警告が出たら、SELF_JOIN.pauseHours 時間、新しく入れない (作り直して、続けて試せないように)。
//                 運営の人は、管理アプリで早めに再開できる
//
// 以前の「公開申請」(ニックネーム案を出して、受付キーで承認を待つ) は、これに置き換えた。

import { randomBytes } from 'node:crypto';
import { PUBLIC_APPLY_GROUP, SELF_JOIN, expiryDayOf, userIdOf } from '@league/invite';
import { DEFAULT_CONFIG, dayIndex, dayStartMs } from '@league/league';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import { TimedSwitch, type TimedState } from './runtime-settings.js';
import type { ServerLedger } from './server-ledger.js';
import type { FileStore } from './store.js';

const LABEL_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const HOUR_MS = 60 * 60 * 1000;

/** 仮IDの名前 (台帳のラベル)。画面には出ない (仮IDのあいだは呼び名で見える) が、ほかの名前とかぶらないように */
function provisionalLabel(): string {
  return `参加者${Array.from(randomBytes(6), (b) => LABEL_CHARS[b & 31]).join('')}`;
}

export interface Joined {
  serial: number;
  userId: string;
  /** 参加コード (別の端末で続けるときに使う。本人に見せる) */
  code: string;
  /** ログインに効く期限 (ms)。なければ null */
  expiresAt: number | null;
}

export class JoinService {
  /** 受付: 環境変数 LEAGUE_APPLY_MODE=manual で常に、または、管理アプリで決めた期限まで (保存の名前は、前の公開申請のまま) */
  private readonly openSwitch: TimedSwitch;

  /** 強い警告で、一般参加を止めている期限 (ms)。止めていなければ null */
  private pausedUntil: number | null;

  constructor(
    private readonly store: FileStore,
    private readonly ledger: ServerLedger,
    private readonly config: ServiceConfig,
    private readonly now: () => number,
  ) {
    this.openSwitch = new TimedSwitch(store, 'applyOpenUntil', now, config.applyMode === 'manual', '参加の受付');
    this.pausedUntil = store.loadSettings().joinPausedUntil ?? null;
  }

  /** 参加を受け付けているか (受付を開いていて、強い警告で止めていない) */
  get open(): boolean {
    return this.openSwitch.active && this.pausedUntilNow() === null;
  }

  /** 強い警告で止めている期限 (ms)。止めていなければ null */
  pausedUntilNow(): number | null {
    return this.pausedUntil !== null && this.now() < this.pausedUntil ? this.pausedUntil : null;
  }

  /** 一般参加の人に強い警告が出たとき: SELF_JOIN.pauseHours 時間、新しく入れない (止めている途中なら、そこから延ばす) */
  pauseAfterWarning(): void {
    this.savePause(this.now() + SELF_JOIN.pauseHours * HOUR_MS);
    console.log(`[league] 一般参加の人に強い警告が出たので、一般参加を ${SELF_JOIN.pauseHours} 時間止めます`);
  }

  /** 強い警告で止めているのを、やめる (管理アプリの「再開」) */
  resumeAfterWarning(): void {
    if (this.pausedUntil === null) return;
    this.savePause(null);
    console.log('[league] 管理アプリで、強い警告で止めていた、一般参加を再開しました');
  }

  private savePause(until: number | null): void {
    this.pausedUntil = until;
    const saved = { ...this.store.loadSettings() };
    if (until === null) delete saved.joinPausedUntil;
    else saved.joinPausedUntil = until;
    this.store.saveSettings(saved);
  }

  openState(): TimedState {
    return this.openSwitch.state();
  }

  /** 時間を決めて、参加を受け付ける (1〜720 時間。0 で、すぐに閉じる)。時間が来ると、自動で閉じる */
  setOpenHours(hours: unknown): TimedState {
    this.openSwitch.setHours(TimedSwitch.checkHours(hours, '参加を受け付ける'));
    return this.openState();
  }

  /** 今日 (日本時間) 一般参加で入った人の数 */
  joinedToday(): number {
    const tz = this.config.league.tzOffsetMinutes ?? DEFAULT_CONFIG.tzOffsetMinutes;
    return this.ledger.selfJoinedSince(dayStartMs(dayIndex(this.now(), tz), tz));
  }

  /** 参加する。仮ID の項目を作って、参加コードを返す (ログインは、呼び出し側) */
  join(): Joined {
    if (!this.open) throw new UserError('いまは、参加を受け付けていません。しばらくしてから、また来てね', 403);
    if (this.joinedToday() >= this.config.joinMaxPerDay) throw new UserError('今日は、参加できる人数がいっぱいになりました。また明日来てね', 503);
    const now = this.now();
    let label = provisionalLabel();
    while (this.ledger.usesLabel(label)) label = provisionalLabel();
    const [entry] = this.ledger.allocate([label], { group: PUBLIC_APPLY_GROUP, expiryDay: expiryDayOf(now) + this.config.codeDays - 1, now, provisional: true, selfJoined: true });
    const e = entry!;
    console.log(`[league] 一般参加で、通し番号 ${e.serial} を作りました (確かめ待ち)`);
    return { serial: e.serial, userId: userIdOf(e.serial), code: this.ledger.code(e), expiresAt: this.ledger.effectiveExpiresAt(e) };
  }
}
