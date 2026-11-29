// 公開申請: 見知らぬ人が、ニックネーム案を出して招待コードを申し込む。HTTP には依存しない (routes-league.ts・routes-admin.ts がつなぐ)。
//
//   申請 (apply)   … ニックネームを検査して保存し、受付キーを1回だけ返す。サーバーが持つのは受付キーのハッシュだけ
//   状態 (status)  … 受付キーを持つ人が確かめる。承認済みなら、一定期間 (既定 7 日) コードを見せる
//   承認 (approve) … 管理者が承認すると、台帳 (公開申請のグループ) に通し番号を割り当てる。コードは保存せず、秘密鍵と台帳から作る
//   却下 (reject)  … 理由は、申請した人に見える。却下されたニックネームは、また申請できる
//
// ニックネームは、検査と管理者の承認を通ったものだけが表示名になり、あとから参加者は変えられない。
// 発行したコードの失効・一覧は、一括発行と同じ (codes.ts)。

import { createHmac, randomBytes } from 'node:crypto';
import { DAY_MS, PUBLIC_APPLY_GROUP, expiryDayOf, type ApplicationState, type ApplicationView } from '@league/invite';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import type { NicknameRules } from './nicknames.js';
import { TimedSwitch, type TimedState } from './runtime-settings.js';
import type { ServerLedger } from './server-ledger.js';
import type { Application, FileStore } from './store.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 招待コードと同じ (I L O U を使わない)
/** 申請の ID (管理者が指定するのに使う。秘密ではない) */
const ID_CHARS = 8;
/** 受付キー (60 ビットの秘密)。サーバーには、鍵つきのハッシュ (HMAC) だけを置く */
const KEY_CHARS = 12;

/** 古い申請を消す日数 (ディスクを使い続けないため) */
const PRUNE_REJECTED_DAYS = 14;
const PRUNE_PENDING_DAYS = 30;
/** 承認済みは、コードを見られる期間のあと、この日数だけ残す (「見られる期間が過ぎた」と伝えるため) */
const PRUNE_APPROVED_EXTRA_DAYS = 60;

function randomChars(n: number): string {
  return Array.from(randomBytes(n), (b) => ALPHABET[b & 31]).join('');
}

/** 入力を正規化する。打ち間違い (小文字・ハイフン・空白・O/I/L) を吸収する。length 文字の正しい文字でなければ null */
function normalizeTyped(text: unknown, length: number, maxInput = 80): string | null {
  if (typeof text !== 'string' || text.length > maxInput) return null;
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === length && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}

/** 受付キーを、4 文字ずつ区切って見せる */
function formatKey(secret: string): string {
  return secret.match(/.{4}/g)!.join('-');
}

/** 管理者が指定する申請の ID (ハイフンや小文字を吸収する)。不正なら null */
export function normalizeApplicationId(text: unknown): string | null {
  return normalizeTyped(text, ID_CHARS, 32);
}

export type ApplyStatus =
  | { state: 'pending'; nickname: string }
  | { state: 'rejected'; nickname: string; reason: string | null }
  | { state: 'approved'; nickname: string; code: string; expiresAt: number | null }
  /** 承認されたが、コードを見られる期間が過ぎた (管理者に聞く) */
  | { state: 'reveal-ended'; nickname: string }
  | { state: 'revoked'; nickname: string }
  | { state: 'expired'; nickname: string };

export class ApplyService {
  private lastPrune = 0;
  /** 受付キーのハッシュ → 申請の ID。起動時に、保存してある申請から作る */
  private readonly keyIndex = new Map<string, string>();
  /** 受付: 環境変数 LEAGUE_APPLY_MODE=manual で常に、または、管理アプリで決めた期限まで */
  private readonly openSwitch: TimedSwitch;

  constructor(
    private readonly store: FileStore,
    private readonly ledger: ServerLedger,
    private readonly nicknames: NicknameRules,
    private readonly config: ServiceConfig,
    private readonly now: () => number,
  ) {
    for (const a of store.applications()) this.keyIndex.set(a.keyHash, a.id);
    this.openSwitch = new TimedSwitch(store, 'applyOpenUntil', now, config.applyMode === 'manual', '公開申請の受付');
  }

  /** 受付キーのハッシュ (サーバーだけが持つ秘密鍵で計算する。保存したファイルが漏れても、キーを総当たりされにくい) */
  private hashKey(secret: string): string {
    return createHmac('sha256', this.config.inviteSecret).update(`league-apply\0${secret}`).digest('hex');
  }

  /** 申請を受け付けているか (環境変数 LEAGUE_APPLY_MODE=manual で常に、または、管理アプリで決めた期限の前) */
  get open(): boolean {
    return this.openSwitch.active;
  }

  openState(): TimedState {
    return this.openSwitch.state();
  }

  /** 時間を決めて、申請を受け付ける (1〜720 時間。0 で、すぐに閉じる)。時間が来ると、自動で閉じる */
  setOpenHours(hours: unknown): TimedState {
    this.openSwitch.setHours(TimedSwitch.checkHours(hours, '申請を受け付ける'));
    return this.openState();
  }

  pendingCount(): number {
    return this.store.applications().filter((a) => a.state === 'pending').length;
  }

  // ---------------------------------------------------------------- 申請する人

  /** 検査 (形式・NG ワード・重複) を通して、整えたニックネームと警告を返す。使えなければ UserError */
  private vet(raw: unknown, exceptId?: string): Pick<Application, 'nickname' | 'warnings'> {
    const r = this.nicknames.vetFormat(raw);
    if (!r.ok) throw new UserError(r.message);
    if (this.nicknames.taken(r.label, exceptId === undefined ? {} : { application: exceptId })) throw new UserError('そのニックネームは、もう使われています。別のニックネームにしてください', 409);
    return { nickname: r.label, warnings: r.warnings };
  }

  /** 申請する。受付キーを返す (これを控えないと、状態を見に来られない。サーバーには残らない) */
  apply(nickname: unknown): { receiptKey: string } {
    if (!this.open) throw new UserError('いまは、申請を受け付けていません', 403);
    if (this.pendingCount() >= this.config.applyMaxPending) {
      throw new UserError('いま申請が多くなっています。しばらくしてから、もう一度申請してください', 503);
    }
    const v = this.vet(nickname);
    let id = randomChars(ID_CHARS);
    while (this.store.application(id)) id = randomChars(ID_CHARS);
    let secret = randomChars(KEY_CHARS);
    while (this.keyIndex.has(this.hashKey(secret))) secret = randomChars(KEY_CHARS);
    const keyHash = this.hashKey(secret);
    this.store.saveApplication({ id, keyHash, ...v, state: 'pending', createdAt: this.now() });
    this.keyIndex.set(keyHash, id);
    return { receiptKey: formatKey(secret) };
  }

  /** 受け付けた振りをするだけの受付キー (ボット対策の罠の項目に書き込まれたとき。何も保存しない) */
  decoyKey(): { receiptKey: string } {
    return { receiptKey: formatKey(randomChars(KEY_CHARS)) };
  }

  /** 受付キーで、申請の状態を見る。承認済みなら、期間内はコードを返す */
  status(receiptKey: unknown): ApplyStatus {
    const key = normalizeTyped(receiptKey, KEY_CHARS);
    const id = key === null ? undefined : this.keyIndex.get(this.hashKey(key));
    const app = id === undefined ? null : this.store.application(id);
    if (!app) throw new UserError('受付キーが違います', 404);
    const nickname = app.nickname;
    if (app.state === 'pending') return { state: 'pending', nickname };
    if (app.state === 'rejected') return { state: 'rejected', nickname, reason: app.reason ?? null };

    const entry = app.serial === undefined ? undefined : this.ledger.entry(app.serial);
    if (!entry) throw new UserError('申請の記録が見つかりません。管理者に連絡してください', 500);
    const status = this.ledger.status(entry);
    if (status !== 'active') return { state: status, nickname };
    if (this.now() - (app.decidedAt ?? 0) >= this.config.applyRevealDays * DAY_MS) return { state: 'reveal-ended', nickname };
    return { state: 'approved', nickname, code: this.ledger.code(entry), expiresAt: this.ledger.expiresAt(entry) };
  }

  // ---------------------------------------------------------------- 管理者

  private view(a: Application): ApplicationView {
    return {
      id: a.id,
      nickname: a.nickname,
      state: a.state,
      createdAt: a.createdAt,
      ...(a.decidedAt !== undefined ? { decidedAt: a.decidedAt } : {}),
      ...(a.reason ? { reason: a.reason } : {}),
      ...(a.serial !== undefined ? { serial: a.serial } : {}),
      warnings: a.warnings,
    };
  }

  /** 申請の一覧 (古い順)。受付キーのハッシュは入らない */
  list(state: ApplicationState | 'all'): ApplicationView[] {
    return this.store
      .applications()
      .filter((a) => state === 'all' || a.state === state)
      .sort((x, y) => x.createdAt - y.createdAt)
      .map((a) => this.view(a));
  }

  private pending(id: unknown): Application {
    const nid = normalizeApplicationId(id);
    const app = nid ? this.store.application(nid) : null;
    if (!app) throw new UserError('その申請はありません', 404);
    if (app.state !== 'pending') throw new UserError(`その申請は、もう${app.state === 'approved' ? '承認' : '却下'}しています`, 409);
    return app;
  }

  /** 承認する。ニックネームを直して承認もできる (直したものも、同じ検査を通す)。コードの有効日数は LEAGUE_CODE_DAYS */
  approve(id: unknown, nickname?: unknown): ApplicationView {
    const app = this.pending(id);
    if (nickname !== undefined && nickname !== app.nickname) Object.assign(app, this.vet(nickname, app.id));
    const now = this.now();
    const [entry] = this.ledger.allocate([app.nickname], { group: PUBLIC_APPLY_GROUP, expiryDay: expiryDayOf(now) + this.config.codeDays - 1, now });
    app.state = 'approved';
    app.serial = entry!.serial;
    app.decidedAt = now;
    this.store.saveApplication(app);
    console.log(`[league] 管理 API で、公開申請 ${app.id} を承認しました (通し番号 ${app.serial})`);
    return this.view(app);
  }

  reject(id: unknown, reason?: unknown): ApplicationView {
    const app = this.pending(id);
    app.state = 'rejected';
    app.decidedAt = this.now();
    const text = typeof reason === 'string' ? reason.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 100) : '';
    if (text) app.reason = text;
    this.store.saveApplication(app);
    console.log(`[league] 管理 API で、公開申請 ${app.id} を却下しました`);
    return this.view(app);
  }

  /** 古い申請を消す (1 時間に 1 回まで。呼ぶ側は気にせず呼んでよい) */
  prune(): void {
    const now = this.now();
    if (now - this.lastPrune < 3_600_000) return;
    this.lastPrune = now;
    for (const a of this.store.applications()) {
      const age = (now - (a.decidedAt ?? a.createdAt)) / DAY_MS;
      const limit = a.state === 'rejected' ? PRUNE_REJECTED_DAYS : a.state === 'pending' ? PRUNE_PENDING_DAYS : this.config.applyRevealDays + PRUNE_APPROVED_EXTRA_DAYS;
      if (age > limit) {
        this.store.deleteApplication(a.id);
        this.keyIndex.delete(a.keyHash);
      }
    }
  }
}
