// 管理者による、参加コードの一括発行・失効・一覧。HTTP には依存しない (routes-admin.ts が HTTP とつなぐ)。
//
// ニックネームは、参加者が自由に決められる文字列を、ランキングに出さないための仕組み。管理者が一覧で渡し、
// 検査 (文字・連絡先らしいもの・NG ワード・重複) を通ったものだけが、台帳に入って表示名になる。参加者は変えられない。

import {
  CANDIDATES_MAX,
  isCandidateCount,
  PUBLIC_APPLY_GROUP,
  PUBLIC_APPLY_GROUP_NAME,
  WARNING_TEXT,
  LOGIN_KEEP_DAYS_MAX,
  checkGroupVisibility,
  expiryDayOf,
  isLoginKeep,
  normalizeForMatch,
  serialOfUserId,
  userIdOf,
  userIdOfSerial,
  type CodeView,
  type GroupChanges,
  type GroupView,
  type GroupVisibility,
  type IssueResult,
  type IssuedEntry,
  type IssuedView,
  type LoginKeep,
} from '@league/invite';
import type { ServiceConfig } from './config.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import type { NicknameRules } from './nicknames.js';
import type { ServerLedger } from './server-ledger.js';

/** 一度に発行できる人数 */
export const MAX_BATCH = 500;
/** グループの名前の長さの上限 */
export const GROUP_NAME_MAX = 20;
/** 有効日数の上限 */
export const CODE_DAYS_MAX = 3000;
/** 仮IDの期限の既定の日数 (講習会の翌週までに、名前を決めてもらう) */
export const PROVISIONAL_DAYS_DEFAULT = 7;
/** 選んだコードへの、まとめての操作の上限 */
export const MAX_SELECT = 5000;

export class CodeAdmin {
  constructor(
    private readonly ledger: ServerLedger,
    private readonly nicknames: NicknameRules,
    /** 失効させるとき、その人のプログラムを消すため */
    private readonly service: LeagueService,
    private readonly config: ServiceConfig,
    private readonly now: () => number,
  ) {}

  /** 主催者の台帳とのつなぎ (グループの担当を一覧に出す・グループを消したら担当から外す)。主催者の仕組みがないときは、何もしない */
  private organizerOf: (group: number) => { id: string; name: string; pending: boolean } | undefined = () => undefined;
  private groupDeleted: (group: number) => void = () => {};

  useOrganizers(hooks: { organizerOf: (group: number) => { id: string; name: string; pending: boolean } | undefined; groupDeleted: (group: number) => void }): void {
    this.organizerOf = hooks.organizerOf;
    this.groupDeleted = hooks.groupDeleted;
  }

  /** グループの名前を整える。使えなければ UserError */
  private vetGroupName(raw: unknown): string {
    if (typeof raw !== 'string') throw new UserError('グループの名前を入れてください');
    const name = raw.normalize('NFC').replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+/g, ' ').trim();
    if (name === '') throw new UserError('グループの名前を入れてください');
    if ([...name].length > GROUP_NAME_MAX) throw new UserError(`グループの名前は ${GROUP_NAME_MAX} 文字までにしてください`);
    return name;
  }

  /**
   * 一括発行 (講習会で配る、など)。1 人でも検査に通らなければ、1 人も発行しない (問題は行ごとに返す)。
   * group: 入れるグループの ID (既存)。groupName: 同じ名前 (表記ゆれを同じとみなす) のグループがあれば、それに入れ、なければ作る。
   * どちらか一方。どちらもなければ、一般参加のグループ。
   * days: 有効日数。省略すると、入れるグループの既定 (新しいグループ・一般参加のグループは、サーバーの既定 LEAGUE_CODE_DAYS)。noExpiry: 期限なし
   */
  issueBatch(rawLabels: unknown, options: { group?: unknown; groupName?: unknown; days?: unknown; noExpiry?: unknown; provisional?: unknown; provisionalDays?: unknown } = {}): IssueResult {
    if (options.provisional !== undefined && typeof options.provisional !== 'boolean') throw new UserError('仮IDにするかどうかの指定が正しくありません');
    const provisional = options.provisional === true;
    // 仮IDの期限 (日数。null: なし。省略: 既定の 7 日)。仮IDでないときは、指定できない
    let provisionalDays: number | null = PROVISIONAL_DAYS_DEFAULT;
    if (options.provisionalDays !== undefined) {
      if (!provisional) throw new UserError('仮IDの期限は、仮IDで発行するときだけ指定できます');
      const d = options.provisionalDays;
      if (d !== null && (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > CODE_DAYS_MAX)) throw new UserError(`仮IDの期限は 1〜${CODE_DAYS_MAX} の整数 (日数) にするか、期限なしにしてください`);
      provisionalDays = d;
    }
    if (!Array.isArray(rawLabels) || rawLabels.length === 0) throw new UserError('ニックネームの一覧を指定してください');
    if (rawLabels.length > MAX_BATCH) throw new UserError(`一度に発行できるのは ${MAX_BATCH} 人までです`);

    if (options.group !== undefined && options.groupName !== undefined) throw new UserError('グループは、ID か名前の、どちらか一方で指定してください');
    let groupName: string | null = null;
    let group: number | undefined = PUBLIC_APPLY_GROUP;
    if (options.group !== undefined) {
      if (typeof options.group !== 'number' || !Number.isInteger(options.group) || !this.ledger.groupById(options.group)) throw new UserError('そのグループはありません', 404);
      group = options.group;
      groupName = this.ledger.groupById(group)!.name;
    } else if (options.groupName !== undefined) {
      groupName = this.vetGroupName(options.groupName);
      group = this.ledger.groupIdByName(groupName);
    }

    // 有効日数: 指定があればそれ。なければ、入れるグループの既定 (新しいグループは、サーバーの既定)
    let days: number | null;
    if (options.noExpiry === true) days = null;
    else if (options.days !== undefined) {
      const d = options.days;
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > CODE_DAYS_MAX) throw new UserError(`有効日数は 1〜${CODE_DAYS_MAX} の整数にしてください`);
      days = d;
    } else days = group === undefined ? this.config.codeDays : this.ledger.defaultDaysOf(group, this.config.codeDays);

    // 検査: 1人ずつ。この一覧の中での重複も止める
    const problems: string[] = [];
    const warnings: IssueResult['warnings'] = [];
    const labels: string[] = [];
    const seen = new Set<string>();
    rawLabels.forEach((raw, i) => {
      const where = `${i + 1} 人目「${typeof raw === 'string' ? raw : ''}」`;
      const r = this.nicknames.vetFormat(raw);
      if (!r.ok) return void problems.push(`${where}: ${r.message}`);
      const key = normalizeForMatch(r.label);
      if (seen.has(key)) return void problems.push(`${where}: この一覧の中に、同じニックネームがあります`);
      seen.add(key);
      if (this.nicknames.taken(r.label)) return void problems.push(`${where}: もう使われているニックネームです`);
      for (const w of r.warnings) warnings.push({ index: i + 1, nickname: r.label, message: WARNING_TEXT[w] });
      labels.push(r.label);
    });
    if (problems.length > 0) throw new UserError(`ニックネームに問題があります。直して、もう一度発行してください\n  ${problems.join('\n  ')}`);

    const now = this.now();
    const expiryDay = days === null ? null : expiryDayOf(now) + days - 1;
    const provisionalExpiryDay = provisional && provisionalDays !== null ? expiryDayOf(now) + provisionalDays - 1 : null;
    // 新しいグループは、この発行の有効日数を、グループの既定にして、発行と同じ保存で作る
    const created = this.ledger.allocate(labels, group === undefined ? { newGroup: { name: groupName!, validityDays: days }, expiryDay, now, provisional, provisionalExpiryDay } : { group, expiryDay, now, provisional, provisionalExpiryDay });
    console.log(`[league] 管理 API で、参加コードを ${created.length} 件発行しました (グループ「${groupName ?? PUBLIC_APPLY_GROUP_NAME}」)`);
    return {
      entries: created.map((e) => ({ serial: e.serial, nickname: e.label, code: this.ledger.code(e), expiresAt: this.ledger.effectiveExpiresAt(e), ...(e.provisional ? { provisional: true } : {}) })),
      warnings,
    };
  }

  /**
   * 発行したコードを失効させる。そのコードのセッションも、すぐに使えなくなる (ログインの確認で、台帳を見るため)。
   * その人のプログラムも消し、対戦とランキングから外す (元に戻せない)。消したプログラムの数を返す。
   * プログラムを消すのは、失効させる直前 (途中で止まっても、失効していなければ、もう一度できる)
   */
  revoke(serial: unknown): { erasedPrograms: number } {
    if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new UserError('通し番号を指定してください');
    if (!this.ledger.isIssued(serial)) throw new UserError('発行したコードではありません', 404);
    if (this.ledger.isRevoked(serial)) throw new UserError('すでに失効しています', 409);
    const erasedPrograms = this.service.erasePrograms(userIdOf(serial));
    this.ledger.revoke(serial);
    console.log(`[league] 管理 API で、通し番号 ${serial} のコードを失効させました`);
    return { erasedPrograms };
  }

  /**
   * 選んだコードを、まとめて失効させて、その人たちのプログラムを消す。1 つでも、発行したコードでなければ、何もしない (404)。
   * すでに失効している人も、残っているプログラムを消す (昔に失効させた人のため)。新しく失効させた数と、消したプログラムの数を返す
   */
  revokeMany(serials: unknown): { revoked: number; erasedPrograms: number } {
    const list = this.serialList(serials);
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    let revoked = 0;
    let erasedPrograms = 0;
    for (const serial of list) {
      erasedPrograms += this.service.erasePrograms(userIdOf(serial));
      if (this.ledger.revoke(serial) === 'revoked') revoked += 1;
    }
    console.log(`[league] 管理 API で、コード ${revoked} 件を失効させ、プログラム ${erasedPrograms} 件を消しました (選んだ ${list.length} 件)`);
    return { revoked, erasedPrograms };
  }

  /**
   * 選んだコードの期限を延ばす (縮めない)。days: 今日から何日、noExpiry: 期限なし。
   * どちらもないときは、それぞれの人のグループの既定の有効日数 (一般参加のグループは、サーバーの設定)。
   * 期限は台帳にあり、コードには入っていないので、延ばしても、コードは変わらない (配り直しは要らない)。延ばした項目を返す
   */
  extendCodes(options: { serials?: unknown; days?: unknown; noExpiry?: unknown }): { entries: IssuedEntry[] } {
    const serials = this.serialList(options.serials);
    const fixedDays = options.noExpiry === true ? null : options.days;
    if (fixedDays !== null && fixedDays !== undefined && (typeof fixedDays !== 'number' || !Number.isInteger(fixedDays) || fixedDays < 1 || fixedDays > CODE_DAYS_MAX)) {
      throw new UserError(`有効日数は 1〜${CODE_DAYS_MAX} の整数にしてください`);
    }
    const today = expiryDayOf(this.now());
    // 期限の日ごとに、まとめて延ばす (指定がなければ、人ごとのグループの既定。違うグループの人が混ざっていてもよい)
    const buckets = new Map<number | null, number[]>();
    for (const serial of serials) {
      const e = this.ledger.entry(serial);
      if (!e) continue;
      const days = fixedDays === undefined ? this.ledger.defaultDaysOf(e.group, this.config.codeDays) : (fixedDays as number | null);
      const expiryDay = days === null ? null : today + days - 1;
      buckets.set(expiryDay, [...(buckets.get(expiryDay) ?? []), serial]);
    }
    const changed = [...buckets].flatMap(([expiryDay, list]) => this.ledger.extend(list, expiryDay));
    console.log(`[league] 管理 API で、コード ${changed.length} 件の期限を延ばしました`);
    return { entries: changed.map((e) => ({ serial: e.serial, nickname: e.label, code: this.ledger.code(e), expiresAt: this.ledger.effectiveExpiresAt(e), ...(e.provisional ? { provisional: true } : {}) })) };
  }

  /** 発行済みのコードの一覧 (新しい順)。コードそのものは入らない */
  issuedList(): IssuedView[] {
    const withProgram = this.service.usersWithPrograms();
    return this.ledger.issuedList().map((v) => ({ ...v, hasProgram: withProgram.has(userIdOf(v.serial)) }));
  }

  /** 発行済みのコードを、もう一度見る (配ったコードをなくした人向け。コードは、秘密鍵と台帳から作り直す) */
  codeOf(serial: unknown): CodeView {
    const n = typeof serial === 'string' && /^\d{1,9}$/.test(serial) ? Number(serial) : serial;
    const e = typeof n === 'number' && Number.isInteger(n) ? this.ledger.entry(n) : undefined;
    if (!e) throw new UserError('発行したコードではありません', 404);
    return { serial: e.serial, nickname: e.label, code: this.ledger.code(e), expiresAt: this.ledger.effectiveExpiresAt(e), status: this.ledger.status(e), ...(e.provisional ? { provisional: true } : {}) };
  }

  /** グループの一覧 (一般参加のグループが先頭) */
  groups(): GroupView[] {
    // グループごとの、試合を待っている人と、優先にしている人の数
    const now = this.now();
    const counts = new Map<number, { waiting: number; priority: number }>();
    for (const userId of new Set(this.service.league.allEntries().filter((e) => !e.fixed && !e.candidate && e.status === 'active').map((e) => e.userId))) {
      const group = this.ledger.groupOf(serialOfUserId(userId) ?? -1);
      if (group === undefined) continue;
      const c = counts.get(group) ?? { waiting: 0, priority: 0 };
      if (this.service.league.isWaiting(userId, now)) c.waiting += 1;
      if (this.service.league.isPriority(userId)) c.priority += 1;
      counts.set(group, c);
    }
    return this.ledger.groupList(this.config.codeDays).map((g) => {
      const organizer = this.organizerOf(g.id);
      const c = counts.get(g.id);
      return { ...g, ...(c?.waiting ? { waiting: c.waiting } : {}), ...(c?.priority ? { priority: c.priority } : {}), ...(organizer ? { organizer } : {}) };
    });
  }

  private vetValidityDays(v: unknown): number | null {
    if (v === null) return null;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > CODE_DAYS_MAX) throw new UserError(`有効日数は 1〜${CODE_DAYS_MAX} の整数にするか、期限なしにしてください`);
    return v;
  }

  /** ログインを残す長さの指定を確かめる。null は「決めない」(グループに従う / サーバーの既定)。許さない形は、UserError */
  private vetLoginKeep(v: unknown): LoginKeep | null {
    if (v === null) return null;
    if (!isLoginKeep(v)) throw new UserError(`ログインを残す長さは、「ブラウザを閉じるまで」か、1〜${LOGIN_KEEP_DAYS_MAX} 日か、決めない (null) にしてください`);
    return v;
  }

  /** 控えの数の指定を確かめる。null は「決めない」(グループに従う / 既定)。許さない形は、UserError */
  private vetCandidates(v: unknown): number | null {
    if (v === null) return null;
    if (!isCandidateCount(v)) throw new UserError(`控えの数は、0〜${CANDIDATES_MAX} の整数か、決めない (null) にしてください`);
    return v;
  }

  private groupIdOf(id: unknown): number {
    if (typeof id !== 'number' || !Number.isInteger(id)) throw new UserError('グループを指定してください');
    return id;
  }

  /** グループを作る。同じ名前があれば、断る (409)。validityDays: 既定の有効日数 (null: 期限なし。省略: サーバーの既定) */
  createGroup(name: unknown, validityDays?: unknown, loginKeep?: unknown): GroupView[] {
    const vetted = this.vetGroupName(name);
    const days = validityDays === undefined ? this.config.codeDays : this.vetValidityDays(validityDays);
    const keep = loginKeep === undefined ? null : this.vetLoginKeep(loginKeep);
    if (!this.ledger.createGroup(vetted, days, this.now(), keep ?? undefined)) throw new UserError('その名前のグループは、もうあります。別の名前にしてください', 409);
    console.log(`[league] 管理 API で、グループ「${vetted}」を作りました`);
    return this.groups();
  }

  /**
   * グループの名前・有効日数・ログインを残す長さ・順位を見せるか・順位表と名前を見せる範囲 (visibility。まるごと置き換える。{} で決まりなし)・控えの数 を変える。
   * 一般参加のグループは、控えの数だけ変えられる (ほかは 409)。ほかのグループと同じ名前は断る (409)。
   * 控えの数を減らすと、多いぶんの控えは、すぐに試合をお休みする (消さない)
   */
  updateGroup(id: unknown, changes: { name?: unknown; validityDays?: unknown; loginKeep?: unknown; showRanking?: unknown; visibility?: unknown; allowNickname?: unknown; candidates?: unknown }): GroupView[] {
    const gid = this.groupIdOf(id);
    if (Object.values(changes).every((v) => v === undefined)) {
      throw new UserError('変えるもの (名前・有効日数・ログインを残す長さ・グループの中の順位を見せるか・順位表と名前を見せる範囲・ニックネームを使うか・控えの数) を指定してください');
    }
    const patch: GroupChanges = {};
    if (changes.candidates !== undefined) patch.candidates = this.vetCandidates(changes.candidates);
    if (changes.allowNickname !== undefined) {
      if (typeof changes.allowNickname !== 'boolean') throw new UserError('ニックネームを使うかは、true か false にしてください');
      patch.allowNickname = changes.allowNickname;
    }
    if (changes.visibility !== undefined) {
      const problem = checkGroupVisibility(changes.visibility);
      if (problem) throw new UserError(problem);
      patch.visibility = changes.visibility as GroupVisibility;
    }
    if (changes.showRanking !== undefined) {
      if (typeof changes.showRanking !== 'boolean') throw new UserError('グループの中の順位を見せるかは、true か false にしてください');
      patch.showRanking = changes.showRanking;
    }
    if (changes.loginKeep !== undefined) patch.loginKeep = this.vetLoginKeep(changes.loginKeep);
    if (changes.name !== undefined) patch.name = this.vetGroupName(changes.name);
    if (changes.validityDays !== undefined) patch.validityDays = this.vetValidityDays(changes.validityDays);
    const r = this.ledger.updateGroup(gid, patch);
    if (r === 'not-found') throw new UserError('そのグループはありません', 404);
    if (r === 'fixed') throw new UserError('一般参加のグループで変えられるのは、控えの数だけです', 409);
    if (r === 'taken') throw new UserError('その名前のグループは、もうあります。別の名前にしてください', 409);
    console.log(`[league] 管理 API で、グループ ${gid} を変えました`);
    return this.groups();
  }

  /** グループを消す。メンバーがいる (失効したコードも含む) グループ・一般参加のグループは、消せない (409) */
  deleteGroup(id: unknown): GroupView[] {
    const gid = this.groupIdOf(id);
    const r = this.ledger.deleteGroup(gid);
    if (r === 'not-found') throw new UserError('そのグループはありません', 404);
    if (r === 'fixed') throw new UserError('一般参加のグループは、消せません', 409);
    if (r === 'has-members') throw new UserError('このグループには、まだメンバーがいます (失効したコードも含みます)。先に、ほかのグループへ移してください', 409);
    this.groupDeleted(gid);
    console.log(`[league] 管理 API で、グループ ${gid} を消しました`);
    return this.groups();
  }

  /** 選んだコードを、既存のグループへ移す。1 つでも発行していない番号が入っていたら、何もしない (404)。一般参加のグループへは移せない (409)。移した数を返す */
  moveCodes(serials: unknown, group: unknown): number {
    const list = this.serialList(serials);
    if (typeof group !== 'number' || !Number.isInteger(group) || !this.ledger.groupById(group)) throw new UserError('移す先のグループがありません', 404);
    if (group === PUBLIC_APPLY_GROUP) throw new UserError('一般参加のグループへは、移せません', 409);
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    const moved = this.ledger.moveEntries(list, group);
    console.log(`[league] 管理 API で、コード ${moved} 件を、グループ ${group} へ移しました`);
    return moved;
  }

  /**
   * 選んだ人だけのログインを残す長さを決める (null: 決めない = グループに従う)。次にログインしたときから効く
   * (すでにあるログインは、そのまま。すぐに切りたいときは cutSessions)。変えた数を返す
   */
  setLoginKeep(serials: unknown, loginKeep: unknown): number {
    const list = this.serialList(serials);
    const keep = this.vetLoginKeep(loginKeep === undefined ? Number.NaN : loginKeep);
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    const changed = this.ledger.setLoginKeep(list, keep);
    console.log(`[league] 管理 API で、${changed} 人のログインを残す長さを変えました (選んだ ${list.length} 人)`);
    return changed;
  }

  /**
   * 選んだ人だけの、控えの数を決める (null: 決めない = グループに従う)。すぐに効く
   * (減らすと、多いぶんの控えは試合をお休みする。消さない)。変えた数を返す
   */
  setCandidates(serials: unknown, candidates: unknown): number {
    const list = this.serialList(serials);
    const n = this.vetCandidates(candidates === undefined ? Number.NaN : candidates);
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    const changed = this.ledger.setCandidates(list, n);
    console.log(`[league] 管理 API で、${changed} 人の控えの数を変えました (選んだ ${list.length} 人)`);
    return changed;
  }

  /** 選んだ人をログアウトさせる (コードもプログラムも、そのまま。その人は、コードでもう一度ログインできる)。ログアウトさせた数 (失効した人を除く) を返す */
  cutSessions(serials: unknown): number {
    const list = this.serialList(serials);
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    const cut = this.ledger.cutSessions(list);
    console.log(`[league] 管理 API で、${cut} 人をログアウトさせました (選んだ ${list.length} 人)`);
    return cut;
  }

  /** このグループの全員をログアウトさせる (講習会の終わりに) */
  cutGroupSessions(id: unknown): void {
    const gid = this.groupIdOf(id);
    if (!this.ledger.cutGroupSessions(gid)) throw new UserError('そのグループはありません', 404);
    console.log(`[league] 管理 API で、グループ ${gid} の全員をログアウトさせました`);
  }

  /** 選んだ人の試合の順番を優先にする / やめる。優先にできるのは、試合を待っている人だけ (ほかは、何もしない)。変わった人数を返す */
  setPriority(serials: unknown, priority: unknown): number {
    const list = this.serialList(serials);
    if (typeof priority !== 'boolean') throw new UserError('優先にするかどうかの指定が正しくありません');
    if (list.some((s) => !this.ledger.isIssued(s))) throw new UserError('発行したコードではない番号が入っています', 404);
    return this.applyPriority(list.map(userIdOfSerial), priority);
  }

  /** グループの、いまのメンバーのうち、試合を待っている人を優先にする (あとから入った人は、入らない) / 全員の優先をやめる。変わった人数を返す */
  setGroupPriority(id: unknown, priority: unknown): number {
    const gid = this.groupIdOf(id);
    if (typeof priority !== 'boolean') throw new UserError('優先にするかどうかの指定が正しくありません');
    if (!this.ledger.groupById(gid)) throw new UserError('そのグループはありません', 404);
    const users = new Set(this.service.league.allEntries().filter((e) => !e.fixed).map((e) => e.userId));
    return this.applyPriority([...users].filter((u) => this.ledger.groupOf(serialOfUserId(u) ?? -1) === gid), priority);
  }

  private applyPriority(userIds: string[], priority: boolean): number {
    const changed = this.service.league.setPriority(userIds, priority, this.now());
    if (changed > 0) this.service.save();
    console.log(`[league] 管理 API で、${changed} 人の試合の優先を${priority ? '始め' : 'やめ'}ました`);
    return changed;
  }

  /** 通し番号の一覧 (重複は除く)。形が正しくなければ UserError */
  private serialList(serials: unknown): number[] {
    if (!Array.isArray(serials) || serials.length === 0 || serials.length > MAX_SELECT || serials.some((s) => typeof s !== 'number' || !Number.isInteger(s))) {
      throw new UserError('通し番号の一覧を指定してください');
    }
    return [...new Set(serials as number[])];
  }

  /** 承認待ちの、ニックネームの申請の数 */
  nameRequestCount(): number {
    return this.ledger.pendingNameRequests().length;
  }

  issuedCount(): number {
    return this.ledger.count();
  }
}
