// サーバーが発行した参加コードの台帳。HTTP にも、ニックネームの検査にも依存しない。
//
// 台帳には、コードも秘密鍵も入らない (通し番号・ニックネーム・グループ・期限・失効の記録だけ)。コードは、秘密鍵と台帳から作り直す。
// ログインのとき、入力されたコードを、ここで引いて確かめる (verifyCode)。

import {
  CANDIDATES_DEFAULT,
  LEGACY_PUBLIC_APPLY_GROUP_NAMES,
  PUBLIC_APPLY_GROUP,
  PUBLIC_APPLY_GROUP_NAME,
  SELF_JOIN,
  deriveCode,
  expiryDayOf,
  expiryEndMs,
  formatCode,
  issue,
  normalizeCode,
  normalizeForMatch,
  revoke,
  userIdOf,
  type GroupChanges,
  type GroupRecord,
  type GroupView,
  type GroupVisibility,
  type IssuedStatus,
  type IssuedView,
  type Ledger,
  type LedgerEntry,
  type LoginKeep,
  type NameRequest,
  type ReviewCause,
} from '@league/invite';
import type { FileStore } from './store.js';

export type VerifyFailure = 'format' | 'not-issued' | 'expired' | 'temp-expired' | 'revoked';

export type VerifyResult = { ok: true; serial: number; userId: string; expiresAt: number | null } | { ok: false; reason: VerifyFailure };

export interface AllocateOptions {
  /** 入れるグループの ID (台帳にあるもの)。newGroup とは、どちらか一方 */
  group?: number;
  /** 仮のニックネーム (仮ID) として発行する */
  provisional?: boolean;
  /** 仮IDの期限の日 (provisional のときだけ。null・省略は、仮IDの期限なし) */
  provisionalExpiryDay?: number | null;
  /** 一般参加 (本人が「参加する」で入った)。許可待ち (組み込みの AI とだけ対戦する) で始まる */
  selfJoined?: boolean;
  /** 新しいグループを作って入れる (作るのは、発行と同じ 1 回の保存。発行に失敗したら、作らない) */
  newGroup?: { name: string; validityDays: number | null };
  /** 期限の日 (台帳の expiryDay)。null なら期限なし */
  expiryDay: number | null;
  now: number;
}

export type RevokeResult = 'revoked' | 'not-found' | 'already-revoked';
export type GroupChange = 'ok' | 'not-found' | 'fixed' | 'taken';
export type GroupDelete = 'ok' | 'not-found' | 'fixed' | 'has-members';

export class ServerLedger {
  private readonly ledger: Ledger;
  private entries = new Map<number, LedgerEntry>();
  /** 10文字のコード (区切りなし) → 項目。秘密鍵から計算して、起動時と発行のたびに作る */
  private byCode = new Map<string, LedgerEntry>();

  constructor(
    private readonly store: FileStore,
    private readonly secret: string,
    private readonly now: () => number,
  ) {
    this.ledger = store.loadInviteLedger();
    // 前の名前 (公開申請・すぐ参加) のままなら、いまの名前 (一般参加) に直す (同じ名前のグループを作っていれば、そのまま)。次に書くときに残る
    const fixed = this.ledger.groups.find((g) => g.id === PUBLIC_APPLY_GROUP);
    if (fixed && LEGACY_PUBLIC_APPLY_GROUP_NAMES.includes(fixed.name) && !this.ledger.groups.some((g) => g.name === PUBLIC_APPLY_GROUP_NAME)) fixed.name = PUBLIC_APPLY_GROUP_NAME;
    this.reindex();
  }

  private reindex(): void {
    this.entries = new Map(this.ledger.entries.map((e) => [e.serial, e]));
    this.byCode = new Map(this.ledger.entries.map((e) => [deriveCode(e.serial, this.secret), e]));
  }

  /** 入力されたコードを、正規化して台帳で引き、期限と失効を確かめる */
  verifyCode(code: string): VerifyResult {
    const normalized = normalizeCode(code);
    if (normalized === null) return { ok: false, reason: 'format' };
    const e = this.byCode.get(normalized);
    if (!e) return { ok: false, reason: 'not-issued' };
    const codeEnd = this.expiresAt(e);
    if (codeEnd !== null && this.now() >= codeEnd) return { ok: false, reason: 'expired' };
    const tempEnd = this.provisionalExpiresAt(e);
    if (tempEnd !== null && this.now() >= tempEnd) return { ok: false, reason: 'temp-expired' };
    if (e.revokedAt !== undefined) return { ok: false, reason: 'revoked' };
    return { ok: true, serial: e.serial, userId: userIdOf(e.serial), expiresAt: this.effectiveExpiresAt(e) };
  }

  // ---------------------------------------------------------------- 調べる

  entry(serial: number): LedgerEntry | undefined {
    return this.entries.get(serial);
  }

  isIssued(serial: number): boolean {
    return this.entries.has(serial);
  }

  isRevoked(serial: number): boolean {
    return this.entries.get(serial)?.revokedAt !== undefined;
  }

  /**
   * このログイン (発行の時刻 iat) を、まだ使ってよいか。失効していなくて、「ログアウトさせる」の印 (この人・このグループ) より新しいこと。
   * ログインのたびに呼ぶので、台帳 (メモリ) を 2 回引くだけにしている
   */
  isSessionValid(serial: number, iat: number): boolean {
    const e = this.entries.get(serial);
    if (!e || e.revokedAt !== undefined) return false;
    const since = Math.max(e.sessionsSince ?? 0, this.groupById(e.group)?.sessionsSince ?? 0);
    return iat >= since;
  }

  /**
   * この人のログインを残す長さ (一人ずつの設定 → グループの設定)。どちらもなければ undefined (サーバーの既定)。
   * 一般参加のグループで、どちらもなければ SELF_JOIN.loginDays 日
   */
  loginKeepOf(serial: number): LoginKeep | undefined {
    const e = this.entries.get(serial);
    if (!e) return undefined;
    return e.loginKeep ?? this.groupById(e.group)?.loginKeep ?? (e.group === PUBLIC_APPLY_GROUP ? SELF_JOIN.loginDays : undefined);
  }

  /**
   * この人が持てる、代表の候補の数 (一人ずつの設定 → グループの設定 → 既定)。既定は、一般参加のグループも、ほかのグループも 0 (候補なし)。
   * 台帳にない人は 0
   */
  candidateLimitOf(serial: number): number {
    const e = this.entries.get(serial);
    if (!e) return 0;
    return e.candidates ?? this.groupById(e.group)?.candidates ?? CANDIDATES_DEFAULT;
  }

  /** 一般参加のグループの人か (呼び名だけ・お休みまでの日数が短い、などの決まりは、入ったときではなく、いまのグループで決める) */
  isSelfJoinGroup(serial: number): boolean {
    return this.entries.get(serial)?.group === PUBLIC_APPLY_GROUP;
  }

  /** ニックネームを申し込めるか。一般参加のグループと、管理者が「ニックネームを使わない」にしたグループの人は、申し込めない */
  nicknameAllowed(serial: number): boolean {
    const id = this.groupOf(serial);
    if (id === undefined || id === PUBLIC_APPLY_GROUP) return false;
    return this.groupById(id)?.noNickname !== true;
  }

  /** ニックネーム (ランキングに出る名前)。台帳になければ null */
  labelOf(serial: number): string | null {
    return this.entries.get(serial)?.label ?? null;
  }

  /** 仮のニックネーム (仮ID) のままか。名前が決まるまでは、どの画面にも出さず、呼び名で出す */
  isProvisional(serial: number): boolean {
    return this.entries.get(serial)?.provisional === true;
  }

  // ---------------------------------------------------------------- 許可待ち (組み込みの AI とだけ対戦する)

  /** 許可待ちか (組み込みの AI とだけ対戦し、順位表にのらない)。台帳になければ false */
  isUnderReview(serial: number): boolean {
    return this.entries.get(serial)?.review !== undefined;
  }

  reviewOf(serial: number): { since: number; cause: ReviewCause } | undefined {
    return this.entries.get(serial)?.review;
  }

  /** 強い警告で、試合を全部止めているか (管理者の許可を待つ) */
  isStopped(serial: number): boolean {
    return this.entries.get(serial)?.review?.cause === 'warning';
  }

  /**
   * 強い警告が出たので、試合を全部止めて、管理者の許可を待つ。保存する。変わったら true。
   * 一般参加の許可待ち (join) や、管理者が許可を取り消した人 (manual) も、止める側に変える (もう止めていれば、何もしない)
   */
  stopForWarning(serial: number, now: number): boolean {
    const e = this.entries.get(serial);
    if (!e || e.review?.cause === 'warning') return false;
    e.review = { since: now, cause: 'warning' };
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /**
   * 許可待ちにする (cause) か、外す (null。管理者の許可)。保存する。変わったら true。
   * すでに許可待ちの人を、もう一度許可待ちにするときは、理由と時刻を変えない (最初の理由を残す)
   */
  setReview(serial: number, cause: ReviewCause | null, now: number): boolean {
    const e = this.entries.get(serial);
    if (!e) return false;
    if (cause === null) {
      if (!e.review) return false;
      delete e.review;
    } else {
      if (e.review) return false;
      e.review = { since: now, cause };
    }
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /** 許可待ちの人 (失効していない)。古い順 */
  reviewEntries(): LedgerEntry[] {
    return this.ledger.entries.filter((e) => e.review !== undefined && e.revokedAt === undefined).sort((a, b) => a.review!.since - b.review!.since);
  }

  /** この時刻より後に、一般参加で入った人の数 (1 日の上限のため) */
  selfJoinedSince(since: number): number {
    return this.ledger.entries.filter((e) => e.selfJoined && e.issuedAt >= since).length;
  }

  /** このニックネーム (表記ゆれを同じとみなす) を、失効していない発行済みの分が、すでに使っているか。exceptSerial の項目は数えない */
  usesLabel(label: string, exceptSerial?: number): boolean {
    const key = normalizeForMatch(label);
    // 承認待ちの、ニックネームの申請 (ほかの人の) も、使われているとみなす (同じ名前を、先に申し込んだ人が優先)
    return this.ledger.entries.some((e) => e.serial !== exceptSerial && e.revokedAt === undefined && (normalizeForMatch(e.label) === key || (e.nameRequest?.state === 'pending' && normalizeForMatch(e.nameRequest.nickname) === key)));
  }

  // ---------------------------------------------------------------- グループ

  groupById(id: number): GroupRecord | undefined {
    return this.ledger.groups.find((g) => g.id === id);
  }

  /** この名前 (表記ゆれを同じとみなす) のグループの ID。なければ undefined */
  groupIdByName(name: string): number | undefined {
    const key = normalizeForMatch(name);
    return this.ledger.groups.find((g) => normalizeForMatch(g.name) === key)?.id;
  }

  /** このグループの既定の有効日数。一般参加のグループは、サーバーの設定 (publicDays) */
  defaultDaysOf(id: number, publicDays: number): number | null {
    if (id === PUBLIC_APPLY_GROUP) return publicDays;
    return this.groupById(id)?.validityDays ?? null;
  }

  /** グループの一覧 (ID の順。一般参加のグループが先頭)。publicDays: 一般参加のグループの有効日数 (サーバーの設定) */
  groupList(publicDays: number): GroupView[] {
    return [...this.ledger.groups]
      .sort((a, b) => a.id - b.id)
      .map((g) => {
        const mine = this.ledger.entries.filter((e) => e.group === g.id);
        const fixed = g.id === PUBLIC_APPLY_GROUP;
        return {
          id: g.id,
          name: g.name,
          validityDays: fixed ? publicDays : g.validityDays,
          createdAt: g.createdAt,
          total: mine.length,
          active: mine.filter((e) => e.revokedAt === undefined).length,
          fixed,
          ...(g.loginKeep !== undefined ? { loginKeep: g.loginKeep } : {}),
          ...(g.hideRanking && !fixed ? { hideRanking: true as const } : {}),
          ...(g.visibility && !fixed ? { visibility: { ...g.visibility } } : {}),
          ...(g.noNickname || fixed ? { noNickname: true as const } : {}),
          ...(g.candidates !== undefined ? { candidates: g.candidates } : {}),
          ...(g.expiryLocked ? { expiryLocked: true as const } : {}),
        };
      });
  }

  /** この人 (通し番号) のグループの ID。台帳にない人は undefined */
  groupOf(serial: number): number | undefined {
    return this.entries.get(serial)?.group;
  }

  /**
   * この人に見せる、グループの中の順位のグループの ID。見せないときは null:
   * 一般参加のグループ (知らない人どうしの集まりなので、グループとしての順位に意味がない) と、管理者が「見せない」にしたグループ
   */
  rankingGroupOf(serial: number): number | null {
    const id = this.groupOf(serial);
    if (id === undefined || id === PUBLIC_APPLY_GROUP) return null;
    const g = this.groupById(id);
    return g && !g.hideRanking ? id : null;
  }

  /**
   * 名前を見せるときの、この人の仲間のグループの ID。同じ値の人どうしには、ニックネームを見せる。
   * 一般参加のグループの人と、台帳にない人は undefined (知らない人どうしなので、仲間にしない)
   */
  circleOf(serial: number): number | undefined {
    const id = this.groupOf(serial);
    return id === PUBLIC_APPLY_GROUP ? undefined : id;
  }

  /** この人のグループの、順位表と名前を見せる範囲の決まり (ないときは undefined) */
  visibilityOf(serial: number): GroupVisibility | undefined {
    const id = this.groupOf(serial);
    return id === undefined ? undefined : this.groupById(id)?.visibility;
  }

  /**
   * グループの名前・有効日数・ログインを残す長さ・順位を見せるか・順位表と名前を見せる範囲・候補の数を変える (検査は、呼び出し側)。
   * 一般参加のグループは、候補の数だけ変えられる (ほかを変えようとしたら、何も変えずに 'fixed')。ほかと同じ名前は断る。保存する
   */
  updateGroup(id: number, changes: GroupChanges): GroupChange {
    const g = this.groupById(id);
    if (!g) return 'not-found';
    if (id === PUBLIC_APPLY_GROUP && Object.entries(changes).some(([k, v]) => k !== 'candidates' && v !== undefined)) return 'fixed';
    // null は「決めない (既定に戻す)」
    if (changes.candidates === null) delete g.candidates;
    else if (changes.candidates !== undefined) g.candidates = changes.candidates;
    if (changes.name !== undefined) {
      const other = this.groupIdByName(changes.name);
      if (other !== undefined && other !== id) return 'taken';
      g.name = changes.name;
    }
    if (changes.validityDays !== undefined) g.validityDays = changes.validityDays;
    // null は「決めない (サーバーの既定に戻す)」
    if (changes.loginKeep === null) delete g.loginKeep;
    else if (changes.loginKeep !== undefined) g.loginKeep = changes.loginKeep;
    if (changes.showRanking === true) delete g.hideRanking;
    else if (changes.showRanking === false) g.hideRanking = true;
    if (changes.allowNickname === true) delete g.noNickname;
    else if (changes.allowNickname === false) g.noNickname = true;
    // 範囲は、まるごと置き換える (空なら、決まりなし)
    if (changes.visibility !== undefined) {
      if (Object.keys(changes.visibility).length === 0) delete g.visibility;
      else g.visibility = { ...changes.visibility };
    }
    this.store.saveInviteLedger(this.ledger);
    return 'ok';
  }

  /** グループを作る (名前の検査は、呼び出し側)。同じ名前があれば、作らず undefined。保存する */
  createGroup(name: string, validityDays: number | null, now: number, loginKeep?: LoginKeep): GroupRecord | undefined {
    if (this.groupIdByName(name) !== undefined) return undefined;
    const g = this.addGroup(name, validityDays, now);
    if (loginKeep !== undefined) g.loginKeep = loginKeep;
    this.store.saveInviteLedger(this.ledger);
    return g;
  }

  /** グループを消す。メンバー (失効したコードも含む) がいるグループと、一般参加のグループは、消せない。保存する */
  deleteGroup(id: number): GroupDelete {
    if (!this.groupById(id)) return 'not-found';
    if (id === PUBLIC_APPLY_GROUP) return 'fixed';
    if (this.ledger.entries.some((e) => e.group === id)) return 'has-members';
    this.ledger.groups = this.ledger.groups.filter((g) => g.id !== id);
    this.store.saveInviteLedger(this.ledger);
    return 'ok';
  }

  /**
   * 選んだ項目を、グループへ移す (呼び出し側が、通し番号とグループの有無を確かめてから呼ぶ)。移した数を返す。保存する。
   * 一般参加のグループから講習会などのグループへ移した人は、管理者が誰か知っている人なので、一般参加の許可待ち (join) を外す
   * (強い警告で止めている人・管理者が許可を取り消した人は、そのまま)
   */
  moveEntries(serials: readonly number[], group: number): number {
    let moved = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (e && e.group !== group) {
        if (e.group === PUBLIC_APPLY_GROUP && e.review?.cause === 'join') delete e.review;
        e.group = group;
        moved += 1;
      }
    }
    if (moved > 0) this.store.saveInviteLedger(this.ledger);
    return moved;
  }

  private addGroup(name: string, validityDays: number | null, now: number): GroupRecord {
    const g: GroupRecord = { id: this.ledger.nextGroupId, name, createdAt: now, validityDays };
    this.ledger.nextGroupId += 1;
    this.ledger.groups.push(g);
    return g;
  }

  // ---------------------------------------------------------------- 発行・失効

  /**
   * ニックネームを、通し番号つきで台帳に書き込んで保存する。
   * まれに、コードがほかの項目とぶつかるときは、通し番号を飛ばす。
   * newGroup があるときは、グループも同じ保存で作る (発行に失敗したら、グループも作らない)
   */
  allocate(labels: string[], options: AllocateOptions): LedgerEntry[] {
    const created: LedgerEntry[] = [];
    const groupsBefore = this.ledger.groups.length;
    const nextGroupBefore = this.ledger.nextGroupId;
    const nextSerialBefore = this.ledger.nextSerial;
    try {
      const group = options.newGroup ? this.addGroup(options.newGroup.name, options.newGroup.validityDays, options.now).id : options.group;
      if (group === undefined || !this.groupById(group)) throw new Error('グループがありません');
      for (const label of labels) {
        while (this.byCode.has(deriveCode(this.ledger.nextSerial, this.secret))) this.ledger.nextSerial += 1;
        const [entry] = issue(this.ledger, [label], {
          group,
          expiryDay: options.expiryDay,
          now: options.now,
          ...(options.provisional ? { provisional: true, provisionalExpiryDay: options.provisionalExpiryDay ?? null } : {}),
          ...(options.selfJoined ? { selfJoined: true } : {}),
        });
        this.byCode.set(deriveCode(entry!.serial, this.secret), entry!);
        created.push(entry!);
      }
    } catch (e) {
      // 途中で止まったら、メモリの台帳を元に戻す (保存していないので、ファイルは元のまま)
      this.ledger.groups.length = groupsBefore;
      this.ledger.nextGroupId = nextGroupBefore;
      this.ledger.nextSerial = nextSerialBefore;
      this.ledger.entries = this.ledger.entries.filter((x) => !created.includes(x));
      this.reindex();
      throw e;
    }
    this.store.saveInviteLedger(this.ledger);
    this.reindex();
    return created;
  }

  /**
   * ニックネームを付け直す (検査は、呼び出し側)。保存する。台帳になければ false。名前が決まったので、仮ID の印は外れ、申請も片づく。
   * byRequest: 本人の申請が承認された (回数に数える)
   */
  rename(serial: number, label: string, byRequest = false): boolean {
    const e = this.entries.get(serial);
    if (!e) return false;
    e.label = label;
    delete e.nameRequest;
    if (byRequest) e.renameCount = (e.renameCount ?? 0) + 1;
    delete e.provisional;
    delete e.provisionalExpiryDay; // 名前が決まったので、仮IDの期限もなくなる (コードの期限だけが残る)
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /**
   * 期限を延ばす。失効していない項目だけ。いまより早くなる場合は、変えない (縮めない)。expiryDay = null は、期限なし。
   * 期限は台帳にあるので、延ばしても、コードは変わらない。変えた項目を返す
   */
  extend(serials: readonly number[], expiryDay: number | null): LedgerEntry[] {
    const changed: LedgerEntry[] = [];
    for (const serial of serials) {
      const e = this.entries.get(serial);
      if (!e || e.revokedAt !== undefined) continue;
      let touched = false;
      if (e.expiryDay !== null && (expiryDay === null || expiryDay > e.expiryDay)) {
        e.expiryDay = expiryDay;
        touched = true;
      }
      // 仮IDの人は、仮IDの期限も、同じ日まで延ばす (期限なしなら、仮IDの期限もなくす)。縮めない
      if (e.provisional && e.provisionalExpiryDay !== undefined) {
        if (expiryDay === null) {
          delete e.provisionalExpiryDay;
          touched = true;
        } else if (expiryDay > e.provisionalExpiryDay) {
          e.provisionalExpiryDay = expiryDay;
          touched = true;
        }
      }
      if (touched) {
        delete e.stopped; // 止めていたコードも、延ばせば使えるようになる (止めた印は外す)
        changed.push(e);
      }
    }
    if (changed.length > 0) this.store.saveInviteLedger(this.ledger);
    return changed;
  }

  // ---------------------------------------------------------------- ニックネームの申請 (本人が出す)

  /** ニックネームの申請を出す (承認待ちの前の申請があれば、置き換える。検査は、呼び出し側)。保存する。失効した・台帳にない人は false */
  requestName(serial: number, nickname: string, warnings: NameRequest['warnings'], now: number): boolean {
    const e = this.entries.get(serial);
    if (!e || e.revokedAt !== undefined) return false;
    e.nameRequest = { nickname, warnings, at: now, state: 'pending' };
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /** 申請を取り下げる (承認待ち・却下の、どちらも消す)。あったら true。保存する */
  clearNameRequest(serial: number): boolean {
    const e = this.entries.get(serial);
    if (!e?.nameRequest) return false;
    delete e.nameRequest;
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /** 承認待ちの申請を却下する (理由は本人に見える)。承認待ちでなければ false。保存する */
  rejectNameRequest(serial: number, reason?: string): boolean {
    const e = this.entries.get(serial);
    if (!e?.nameRequest || e.nameRequest.state !== 'pending') return false;
    e.nameRequest.state = 'rejected';
    if (reason) e.nameRequest.reason = reason;
    else delete e.nameRequest.reason;
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /** この人の申請 (承認待ち・却下)。なければ undefined */
  nameRequestOf(serial: number): NameRequest | undefined {
    return this.entries.get(serial)?.nameRequest;
  }

  /** 承認待ちの申請を持つ項目 (古い順)。失効した人は入れない */
  pendingNameRequests(): LedgerEntry[] {
    return this.ledger.entries.filter((e) => e.revokedAt === undefined && e.nameRequest?.state === 'pending').sort((a, b) => a.nameRequest!.at - b.nameRequest!.at || a.serial - b.serial);
  }

  /** 選んだ人だけのログインを残す長さを決める (null: 決めない = グループに従う)。呼び出し側が、通し番号を確かめてから呼ぶ。変えた数を返す。保存する */
  setLoginKeep(serials: readonly number[], keep: LoginKeep | null): number {
    let changed = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e) continue;
      if (keep === null ? e.loginKeep === undefined : e.loginKeep === keep) continue;
      if (keep === null) delete e.loginKeep;
      else e.loginKeep = keep;
      changed += 1;
    }
    if (changed > 0) this.store.saveInviteLedger(this.ledger);
    return changed;
  }

  /** 選んだ人だけの、代表の候補の数を決める (null: 決めない = グループに従う)。呼び出し側が、通し番号と数を確かめてから呼ぶ。変えた数を返す。保存する */
  setCandidates(serials: readonly number[], candidates: number | null): number {
    let changed = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e) continue;
      if (candidates === null ? e.candidates === undefined : e.candidates === candidates) continue;
      if (candidates === null) delete e.candidates;
      else e.candidates = candidates;
      changed += 1;
    }
    if (changed > 0) this.store.saveInviteLedger(this.ledger);
    return changed;
  }

  /** 選んだ人を、いまの時刻でログアウトさせる (その人は、コードでもう一度ログインする。コードもプログラムも、そのまま)。保存する */
  cutSessions(serials: readonly number[]): number {
    const now = this.now();
    let cut = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e || e.revokedAt !== undefined) continue;
      e.sessionsSince = now;
      cut += 1;
    }
    if (cut > 0) this.store.saveInviteLedger(this.ledger);
    return cut;
  }

  /** このグループの全員を、いまの時刻でログアウトさせる (印はグループに 1 つ。講習会の終わりに使う)。グループがなければ false。保存する */
  cutGroupSessions(id: number): boolean {
    const g = this.groupById(id);
    if (!g) return false;
    g.sessionsSince = this.now();
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  // ---------------------------------------------------------------- 主催者の操作のための部品 (organizers.ts)

  /**
   * コードを止める (漏れたカードなど。失効と違い、元に戻せる)。期限を昨日にして、ログインも切る。止める前の期限を残す。
   * 失効した・もう止めている項目は、飛ばす。止めた数を返す。保存する
   */
  stopCodes(serials: readonly number[]): number {
    const now = this.now();
    const yesterday = expiryDayOf(now) - 1;
    let n = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e || e.revokedAt !== undefined || e.stopped) continue;
      e.stopped = { at: now, expiryDay: e.expiryDay, ...(e.provisionalExpiryDay !== undefined ? { provisionalExpiryDay: e.provisionalExpiryDay } : {}) };
      e.expiryDay = yesterday;
      if (e.provisionalExpiryDay !== undefined) e.provisionalExpiryDay = Math.min(e.provisionalExpiryDay, yesterday);
      e.sessionsSince = now;
      n += 1;
    }
    if (n > 0) this.store.saveInviteLedger(this.ledger);
    return n;
  }

  /** 止めたコードを、止める前の期限に戻す。止めていない項目は、飛ばす。戻した数を返す。保存する */
  unstopCodes(serials: readonly number[]): number {
    let n = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e || e.revokedAt !== undefined || !e.stopped) continue;
      e.expiryDay = e.stopped.expiryDay;
      if (e.stopped.provisionalExpiryDay !== undefined) e.provisionalExpiryDay = e.stopped.provisionalExpiryDay;
      delete e.stopped;
      n += 1;
    }
    if (n > 0) this.store.saveInviteLedger(this.ledger);
    return n;
  }

  /** 人の期限の固定を付ける・外す (管理者)。変えた数を返す。保存する */
  setExpiryLock(serials: readonly number[], locked: boolean): number {
    let n = 0;
    for (const serial of new Set(serials)) {
      const e = this.entries.get(serial);
      if (!e || (e.expiryLocked === true) === locked) continue;
      if (locked) e.expiryLocked = true;
      else delete e.expiryLocked;
      n += 1;
    }
    if (n > 0) this.store.saveInviteLedger(this.ledger);
    return n;
  }

  /** グループの既定の有効日数の固定を付ける・外す (管理者)。グループがなければ false。保存する */
  setGroupExpiryLock(id: number, locked: boolean): boolean {
    const g = this.groupById(id);
    if (!g || id === PUBLIC_APPLY_GROUP) return false;
    if (locked) g.expiryLocked = true;
    else delete g.expiryLocked;
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  /** ログインした日を残す (日付だけ。同じ日に何度ログインしても、書くのは 1 回) */
  recordLogin(serial: number): void {
    const e = this.entries.get(serial);
    const today = expiryDayOf(this.now());
    if (!e || e.lastLoginDay === today) return;
    e.lastLoginDay = today;
    this.store.saveInviteLedger(this.ledger);
  }

  /** このグループたちの項目 (失効したものも含む) */
  entriesInGroups(groups: ReadonlySet<number>): LedgerEntry[] {
    return this.ledger.entries.filter((e) => groups.has(e.group));
  }

  /** このグループたちの、期限が切れていない人の数 (止めた・期限の切れた・失効した人は数えない)。主催者の発行の上限に使う */
  activeCountIn(groups: ReadonlySet<number>): number {
    return this.ledger.entries.filter((e) => groups.has(e.group) && this.status(e) === 'active').length;
  }

  revoke(serial: number): RevokeResult {
    if (!this.entries.has(serial)) return 'not-found';
    if (!revoke(this.ledger, serial, this.now())) return 'already-revoked';
    this.store.saveInviteLedger(this.ledger);
    return 'revoked';
  }

  /** 失効している項目 (古い失効から順) */
  revokedEntries(): LedgerEntry[] {
    return this.ledger.entries.filter((e) => e.revokedAt !== undefined).sort((a, b) => a.revokedAt! - b.revokedAt!);
  }

  /**
   * 失効している項目を、台帳から消す (完全な削除)。失効していない項目・台帳にない通し番号は、何もしない (false)。保存する。
   * 通し番号は戻さない (nextSerial はそのまま): 同じコードが、別の人に配られないように。消したコードは、「発行していない」と断られる
   */
  purge(serial: number): boolean {
    if (!this.isRevoked(serial)) return false;
    this.ledger.entries = this.ledger.entries.filter((e) => e.serial !== serial);
    this.reindex();
    this.store.saveInviteLedger(this.ledger);
    return true;
  }

  // ---------------------------------------------------------------- コード・状態・一覧

  /** コードを、秘密鍵と台帳の項目から作る (台帳には、コードを残していない) */
  code(e: LedgerEntry): string {
    return formatCode(deriveCode(e.serial, this.secret));
  }

  /** コードの有効期限 (ms。この時刻になると使えなくなる)。期限なしは null */
  expiresAt(e: LedgerEntry): number | null {
    return e.expiryDay === null ? null : expiryEndMs(e.expiryDay);
  }

  /** 仮IDの期限 (ms)。仮IDのあいだだけ。なければ null */
  provisionalExpiresAt(e: LedgerEntry): number | null {
    return e.provisional && e.provisionalExpiryDay !== undefined ? expiryEndMs(e.provisionalExpiryDay) : null;
  }

  /** ログインに効く期限: コードの期限と、仮IDの期限の、早いほう。どちらもなければ null */
  effectiveExpiresAt(e: LedgerEntry): number | null {
    const code = this.expiresAt(e);
    const temp = this.provisionalExpiresAt(e);
    if (code === null) return temp;
    return temp === null ? code : Math.min(code, temp);
  }

  status(e: LedgerEntry): IssuedStatus {
    if (e.revokedAt !== undefined) return 'revoked';
    const expiresAt = this.effectiveExpiresAt(e);
    return expiresAt !== null && this.now() >= expiresAt ? 'expired' : 'active';
  }

  /** 発行した数 (失効・期限切れも含む) */
  count(): number {
    return this.ledger.entries.length;
  }

  /** 台帳の写し (バックアップ用)。コードも秘密鍵も入っていない */
  snapshot(): Ledger {
    return structuredClone(this.ledger);
  }

  /** 発行済みのコードの一覧 (新しい順)。コードそのものは含まない。プログラムが残っているか (hasProgram) は、リーグの側で足す */
  issuedList(): Omit<IssuedView, 'hasProgram'>[] {
    return [...this.ledger.entries]
      .sort((a, b) => b.issuedAt - a.issuedAt || b.serial - a.serial)
      .map((e) => ({
        serial: e.serial,
        nickname: e.label,
        group: e.group,
        groupName: this.groupById(e.group)?.name ?? '',
        issuedAt: e.issuedAt,
        expiresAt: this.expiresAt(e),
        ...(e.revokedAt !== undefined ? { revokedAt: e.revokedAt } : {}),
        ...(e.loginKeep !== undefined ? { loginKeep: e.loginKeep } : {}),
        ...(e.candidates !== undefined ? { candidates: e.candidates } : {}),
        ...(e.provisional ? { provisional: true } : {}),
        ...(this.provisionalExpiresAt(e) !== null ? { provisionalExpiresAt: this.provisionalExpiresAt(e)! } : {}),
        ...(e.expiryLocked ? { expiryLocked: true as const } : {}),
        ...(e.stopped ? { stopped: true as const } : {}),
        status: this.status(e),
      }));
  }
}
