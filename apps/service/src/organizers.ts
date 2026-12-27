// 主催者 (講習会を開く人) の台帳。管理者が管理アプリで作り、主催者は主催者の画面 (/organize) で、自分のグループを回す。
// 仕様: docs/league/organizer.md。
//
//   - 主催者コード: 管理者が出す。1 回きり・72 時間。最初のパスキーを登録するときだけ使う。サーバーは HMAC だけを持つ
//   - パスキー (WebAuthn): 公開鍵だけを持つ (秘密は端末の中)。1 人 5 つまで
//   - ログインの証し: メモリの中だけ (再起動で消える)。12 時間で切れ、15 分操作がなければ切れる。サーバーは HMAC だけを持つ
//   - その場の確かめ直し: コードを出す・CSV・まとめて発行の前に、パスキーをもう一度。5 分続けて効く
//   - 主催者ごとの設定: グループを自由に作れるか (G3)・発行できる人数の上限・資格の期限
//   - 戻したあと: いちばん新しいバックアップから戻したときは、そのまま使える。古いバックアップから戻したときは、主催者の資格を全部止めて、
//     管理者が見直して再開する (backup.ts)
//
// HTTP には依存しない (routes-organizer.ts と、管理 API が使う)。

import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { OrganizerAdminView, OrganizerAuditEntry, OrganizerSettingsView } from '@league/invite';
import { UserError } from './errors.js';
import type { FileStore } from './store.js';

/** 主催者ごとの設定の既定 (計画 3.3) */
export const ORGANIZER_DEFAULTS: Readonly<OrganizerSettingsView> = { freeGroups: false, issueCap: 50 };
/** 資格の期限の既定 (日) */
export const ORGANIZER_TERM_DAYS = 90;
export const ORGANIZER_TERM_DAYS_MAX = 3650;
export const ISSUE_CAP_MAX = 5000;
export const MAX_PASSKEYS = 5;
export const MAX_ORGANIZER_PUSH = 5;
export const ORGANIZER_NAME_MAX = 30;
/** 主催者コードの有効時間 */
export const ORGANIZER_CODE_TTL_MS = 72 * 3_600_000;
/** ログインの証しの、いちばん長い時間と、操作がないときに切れるまでの時間 */
export const SESSION_MAX_MS = 12 * 3_600_000;
export const SESSION_IDLE_MS = 15 * 60_000;
/** その場の確かめ直しが続けて効く時間 */
export const STEP_UP_MS = 5 * 60_000;
/** 一時コード (ほかの端末で入る・確かめ直す) の有効な長さ */
export const DEVICE_CODE_TTL_MS = 10 * 60_000;
/** パスキーの確かめ (challenge) の有効時間 */
const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_CHALLENGES = 1000;
const DAY_MS = 86_400_000;

/** 主催者コードの文字 (見間違えやすい 0 O 1 I を使わない)。15 文字 = 約 75 ビット */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 15;
const DEVICE_CODE_LENGTH = 8;

export interface PasskeyRecord {
  /** 資格の ID (base64url) */
  id: string;
  /** 公開鍵 (COSE。base64url) */
  publicKey: string;
  counter: number;
  transports?: string[];
  /** 鍵の種類の ID (登録の答えの AAGUID)。保存場所の名前を出すのに使う (passkey-kinds.ts)。前に登録したものにはない */
  aaguid?: string;
  /** 主催者が付ける名前 (「自分のスマホ」など) */
  name: string;
  createdAt: number;
  lastUsedAt: number;
}

export interface OrganizerPush {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface OrganizerRecord {
  id: string;
  /** 表示名 (管理者が付ける。主催者の画面と記録に出る) */
  name: string;
  createdAt: number;
  /** 担当のグループ (発行できる) */
  groups: number[];
  /** 主催者が作って、管理者の承認を待っているグループ (G2)。発行はできない */
  pendingGroups: number[];
  settings: OrganizerSettingsView;
  /** 資格の期限 (ms)。過ぎるとログインできない (グループと参加者は残る) */
  expiresAt: number;
  /** 管理者が、自分を主催者にしたもの */
  self?: true;
  /** (管理者自身のときだけ) 担当のグループの名前の申請を、管理アプリの「確認待ち」にも残す */
  keepInAdminQueue?: true;
  /** 管理者が止めた時刻 */
  stoppedAt?: number;
  /** バックアップから戻した時刻。管理者が再開するまで使えない */
  heldAfterRestore?: number;
  /** WebAuthn の user.id (base64url。ランダム。個人の情報を入れない) */
  userHandle: string;
  passkeys: PasskeyRecord[];
  /** 出したまま、まだ使われていない主催者コード (HMAC と期限) */
  code?: { hash: string; expiresAt: number };
  push: OrganizerPush[];
  /** 最後にログインした時刻 */
  lastLoginAt?: number;
  /** 通知を送った記録 (同じことを何度も送らないため) */
  notified?: { capWarn?: boolean; expiryWarn?: boolean; nameAt?: number; nameCount?: number; digestDay?: number; digestAt?: number };
}

export interface StoredOrganizers {
  version: 1;
  organizers: OrganizerRecord[];
}

export type OrganizerState = OrganizerAdminView['state'];

interface Session {
  organizerId: string;
  createdAt: number;
  lastActiveAt: number;
  stepUpUntil: number;
  /** 一時コードで、パスキーを作らずに入った (共用の端末)。確かめ直しも一時コードで行う */
  viaCode: boolean;
}

/** 一時コード (メモリだけ。サーバーを起動し直すと消える) */
interface DeviceCode {
  organizerId: string;
  expiresAt: number;
}

export interface ChallengeRecord {
  /** register: 主催者コードで最初のパスキー / device: 一時コードで、この端末のパスキー */
  kind: 'register' | 'login' | 'step-up' | 'device';
  organizerId: string | null;
  /** register・device のとき: 使う主催者コード・一時コードの HMAC (登録が済んだら使い切る) */
  codeHash?: string;
  /** step-up のとき: 頼んだログインの証し (の HMAC) */
  sessionKey?: string;
  expiresAt: number;
}

/** 名前を整える (制御文字を除き、長さを切る) */
export function cleanName(raw: unknown, max: number, what: string): string {
  const text = typeof raw === 'string' ? raw.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  if (!text) throw new UserError(`${what}を入れてください`);
  if ([...text].length > max) throw new UserError(`${what}は ${max} 文字までにしてください`);
  return text;
}

/** 入力された主催者コードを、区切りなしの大文字にする。形が違えば null */
export function normalizeOrganizerCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const s = raw.toUpperCase().replace(/[\s\-‐－ー_]/g, '');
  if (s.length !== CODE_LENGTH || [...s].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return s;
}

/** 入力された一時コードを、区切りなしの大文字にする。形が違えば null */
export function normalizeDeviceCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const s = raw.toUpperCase().replace(/[\s\-‐－ー_]/g, '');
  if (s.length !== DEVICE_CODE_LENGTH || [...s].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return s;
}

function newOrganizerCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10)}`;
}

export class OrganizerRegistry {
  private readonly key: Buffer;
  /** ログインの証しの HMAC → 中身 (メモリだけ) */
  private readonly sessions = new Map<string, Session>();
  /** パスキーの確かめ (challenge) → 中身 (メモリだけ) */
  private readonly challenges = new Map<string, ChallengeRecord>();
  /** 一時コードの HMAC → 中身 (メモリだけ。1 人 1 つ) */
  private readonly deviceCodes = new Map<string, DeviceCode>();
  /** 最後に、主催者の資格を取り上げた・弱めた時刻。メモリだけ */
  private revokedAt: number | null = null;

  constructor(
    private readonly store: FileStore,
    inviteSecret: string,
    private readonly now: () => number,
  ) {
    // 鍵は参加コードの秘密鍵から、用途を分けて作る
    this.key = createHmac('sha256', Buffer.from(inviteSecret, 'base64')).update('league-organizer-v1').digest();
  }

  private mac(v: string): string {
    return createHmac('sha256', this.key).update(v).digest('hex');
  }

  private load(): StoredOrganizers {
    return this.store.loadOrganizers();
  }

  private save(d: StoredOrganizers): void {
    this.store.saveOrganizers(d);
  }

  /**
   * 最後に、主催者の資格を取り上げた・弱めた時刻 (起動してからなければ null)。止める・消す・担当を外す・設定や期限の変更・パスキーを消す・
   * 主催者コードを使い切る (出し直す)。保守プログラムと管理アプリは、これが変わったら、すぐにバックアップを取り直す
   * (いちばん新しいバックアップから戻した主催者は、止めずに使わせるため。backup.ts)
   */
  lastRevokedAt(): number | null {
    return this.revokedAt;
  }

  private markRevoked(): void {
    this.revokedAt = this.now();
  }

  /** 1 人を読み、変えて、保存する */
  private mutate<T>(id: string, f: (o: OrganizerRecord, all: StoredOrganizers) => T): T {
    const d = this.load();
    const o = d.organizers.find((x) => x.id === id);
    if (!o) throw new UserError('その主催者はいません', 404);
    const r = f(o, d);
    this.save(d);
    return r;
  }

  // ---------------------------------------------------------------- 調べる

  all(): OrganizerRecord[] {
    return this.load().organizers;
  }

  get(id: string): OrganizerRecord | undefined {
    return this.load().organizers.find((o) => o.id === id);
  }

  stateOf(o: OrganizerRecord): OrganizerState {
    if (o.heldAfterRestore !== undefined) return 'held';
    if (o.stoppedAt !== undefined) return 'stopped';
    if (this.now() >= o.expiresAt) return 'expired';
    if (o.passkeys.length === 0) return 'unregistered';
    return 'active';
  }

  /** ログインして、操作できる主催者か (止めていない・戻したあとの見直し待ちでない・期限内) */
  isWorking(o: OrganizerRecord): boolean {
    return o.heldAfterRestore === undefined && o.stoppedAt === undefined && this.now() < o.expiresAt;
  }

  /** このグループを担当している主催者 (承認待ちも含む)。いなければ undefined */
  ownerOf(groupId: number): OrganizerRecord | undefined {
    return this.all().find((o) => o.groups.includes(groupId) || o.pendingGroups.includes(groupId));
  }

  /**
   * 名前の申請を主催者にまかせているグループ (管理者の「確認待ち」から外す)。
   * 働いている主催者が担当しているグループだけ。止めた・期限の切れた・戻したあとの主催者のグループは、管理者に戻す。
   * 管理者自身が主催者で「確認待ちに残す」にしているものも、外さない
   */
  delegatedGroups(): Set<number> {
    const out = new Set<number>();
    for (const o of this.all()) {
      if (!this.isWorking(o) || o.passkeys.length === 0 || (o.self && o.keepInAdminQueue)) continue;
      for (const g of o.groups) out.add(g);
    }
    return out;
  }

  // ---------------------------------------------------------------- 管理者の操作 (管理 API)

  /** 主催者を作り、主催者コードを出す */
  create(input: { name: unknown; settings?: unknown; termDays?: unknown; self?: unknown; groups?: number[] }): { organizer: OrganizerRecord; code: string; expiresAt: number } {
    const name = cleanName(input.name, ORGANIZER_NAME_MAX, '主催者の名前');
    const settings = this.vetSettings(input.settings ?? {}, { ...ORGANIZER_DEFAULTS });
    const termDays = input.termDays === undefined ? ORGANIZER_TERM_DAYS : this.vetTermDays(input.termDays);
    if (input.self !== undefined && typeof input.self !== 'boolean') throw new UserError('管理者自身かどうかの指定が正しくありません');
    const d = this.load();
    if (d.organizers.some((o) => o.name === name)) throw new UserError('同じ名前の主催者が、もういます。区別できる名前にしてください', 409);
    const t = this.now();
    const code = newOrganizerCode();
    const o: OrganizerRecord = {
      id: randomBytes(6).toString('hex'),
      name,
      createdAt: t,
      groups: [],
      pendingGroups: [],
      settings,
      expiresAt: t + termDays * DAY_MS,
      ...(input.self === true ? { self: true as const } : {}),
      userHandle: randomBytes(16).toString('base64url'),
      passkeys: [],
      code: { hash: this.mac(normalizeOrganizerCode(code)!), expiresAt: t + ORGANIZER_CODE_TTL_MS },
      push: [],
    };
    for (const g of input.groups ?? []) this.takeGroup(d, o, g);
    d.organizers.push(o);
    this.save(d);
    return { organizer: o, code, expiresAt: o.code!.expiresAt };
  }

  /** 主催者コードを出し直す (パスキーを全部なくしたとき・使う前に期限が切れたとき)。前のコードは使えなくなる */
  reissueCode(id: string): { code: string; expiresAt: number } {
    const code = newOrganizerCode();
    const expiresAt = this.now() + ORGANIZER_CODE_TTL_MS;
    this.mutate(id, (o) => {
      o.code = { hash: this.mac(normalizeOrganizerCode(code)!), expiresAt };
    });
    this.markRevoked();
    return { code, expiresAt };
  }

  private vetTermDays(v: unknown): number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > ORGANIZER_TERM_DAYS_MAX) throw new UserError(`資格の期限は 1〜${ORGANIZER_TERM_DAYS_MAX} の日数にしてください`);
    return v;
  }

  private vetSettings(raw: unknown, base: OrganizerSettingsView): OrganizerSettingsView {
    const s = raw as Partial<Record<keyof OrganizerSettingsView, unknown>> | null;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new UserError('主催者ごとの設定が正しくありません');
    const out = { ...base };
    if (s.freeGroups !== undefined) {
      if (typeof s.freeGroups !== 'boolean') throw new UserError('グループを自由に作れるかは、true か false にしてください');
      out.freeGroups = s.freeGroups;
    }
    if (s.issueCap !== undefined) {
      if (typeof s.issueCap !== 'number' || !Number.isInteger(s.issueCap) || s.issueCap < 0 || s.issueCap > ISSUE_CAP_MAX) throw new UserError(`発行できる人数の上限は 0〜${ISSUE_CAP_MAX} の整数にしてください`);
      out.issueCap = s.issueCap;
    }
    return out;
  }

  /** 名前・主催者ごとの設定・資格の期限 (今日から何日)・確認待ちに残すか を変える */
  update(id: string, changes: { name?: unknown; settings?: unknown; termDays?: unknown; keepInAdminQueue?: unknown }): void {
    const d = this.load();
    const o = d.organizers.find((x) => x.id === id);
    if (!o) throw new UserError('その主催者はいません', 404);
    if (changes.name !== undefined) {
      const name = cleanName(changes.name, ORGANIZER_NAME_MAX, '主催者の名前');
      if (d.organizers.some((x) => x.id !== id && x.name === name)) throw new UserError('同じ名前の主催者が、もういます', 409);
      o.name = name;
    }
    if (changes.settings !== undefined) {
      const next = this.vetSettings(changes.settings, o.settings);
      if (next.issueCap !== o.settings.issueCap) delete o.notified?.capWarn;
      o.settings = next;
    }
    if (changes.termDays !== undefined) {
      o.expiresAt = this.now() + this.vetTermDays(changes.termDays) * DAY_MS;
      if (o.notified) delete o.notified.expiryWarn;
    }
    if (changes.keepInAdminQueue !== undefined) {
      if (typeof changes.keepInAdminQueue !== 'boolean') throw new UserError('確認待ちに残すかは、true か false にしてください');
      if (!o.self && changes.keepInAdminQueue) throw new UserError('確認待ちに残せるのは、管理者自身が主催するときだけです', 409);
      if (changes.keepInAdminQueue) o.keepInAdminQueue = true;
      else delete o.keepInAdminQueue;
    }
    this.save(d);
    this.markRevoked();
  }

  /** 止める (すぐにログインできなくなる。通知の登録も消す)。再開できる */
  stop(id: string): void {
    this.mutate(id, (o) => {
      o.stoppedAt = this.now();
      o.push = [];
    });
    this.markRevoked();
    this.dropSessionsOf(id);
  }

  resume(id: string): void {
    this.mutate(id, (o) => {
      delete o.stoppedAt;
      delete o.heldAfterRestore;
    });
  }

  /** 主催者を消す (担当のグループと参加者は残る)。パスキー・通知の登録も消える */
  remove(id: string): void {
    const d = this.load();
    const next = d.organizers.filter((o) => o.id !== id);
    if (next.length === d.organizers.length) throw new UserError('その主催者はいません', 404);
    this.save({ version: 1, organizers: next });
    this.markRevoked();
    this.dropSessionsOf(id);
  }

  /**
   * グループを担当させる (ほかの主催者の担当なら、付け替える)。pending: 管理者の承認を待つグループとして (G2)。
   * 一般参加のグループは担当にできない (呼び出し側で確かめる)
   */
  assignGroup(id: string, groupId: number, pending = false): void {
    const d = this.load();
    const o = d.organizers.find((x) => x.id === id);
    if (!o) throw new UserError('その主催者はいません', 404);
    this.takeGroup(d, o, groupId, pending);
    this.save(d);
    this.markRevoked(); // 付け替えると、前の担当から外れる
  }

  private takeGroup(d: StoredOrganizers, o: OrganizerRecord, groupId: number, pending = false): void {
    for (const x of d.organizers) {
      x.groups = x.groups.filter((g) => g !== groupId);
      x.pendingGroups = x.pendingGroups.filter((g) => g !== groupId);
    }
    (pending ? o.pendingGroups : o.groups).push(groupId);
  }

  /** グループの担当を外す (どの主催者にも属さないグループになる) */
  unassignGroup(groupId: number): void {
    const d = this.load();
    for (const x of d.organizers) {
      x.groups = x.groups.filter((g) => g !== groupId);
      x.pendingGroups = x.pendingGroups.filter((g) => g !== groupId);
    }
    this.save(d);
    this.markRevoked();
  }

  /** 承認待ちのグループ (G2) を承認する。承認した主催者を返す */
  approveGroup(groupId: number): OrganizerRecord {
    const d = this.load();
    const o = d.organizers.find((x) => x.pendingGroups.includes(groupId));
    if (!o) throw new UserError('承認を待っているグループではありません', 404);
    o.pendingGroups = o.pendingGroups.filter((g) => g !== groupId);
    o.groups.push(groupId);
    this.save(d);
    return o;
  }

  /** 承認待ちのグループの数 (管理者の確認待ち) */
  pendingGroupCount(): number {
    return this.all().reduce((n, o) => n + (this.isWorking(o) ? o.pendingGroups.length : 0), 0);
  }

  /** グループを消したとき、担当からも外す */
  forgetGroup(groupId: number): void {
    const d = this.load();
    let touched = false;
    for (const x of d.organizers) {
      const before = x.groups.length + x.pendingGroups.length;
      x.groups = x.groups.filter((g) => g !== groupId);
      x.pendingGroups = x.pendingGroups.filter((g) => g !== groupId);
      if (x.groups.length + x.pendingGroups.length !== before) touched = true;
    }
    if (touched) {
      this.save(d);
      this.markRevoked();
    }
  }

  /**
   * バックアップから戻したあとに呼ぶ: 主催者を全部「見直し待ち」にする (自動でも手でも)。
   * 戻した台帳では、グループの番号が巻き戻り、あとで作るグループが、前の担当と同じ番号になりうる。管理者が見直して再開する
   */
  holdAllAfterRestore(at: number): number {
    const d = this.load();
    for (const o of d.organizers) o.heldAfterRestore = at;
    if (d.organizers.length > 0) this.save(d);
    this.sessions.clear();
    return d.organizers.length;
  }

  // ---------------------------------------------------------------- 主催者自身の操作

  /** 主催者コードを確かめる (使わない)。主催者を返す。違えば UserError */
  checkCode(raw: unknown): { organizer: OrganizerRecord; codeHash: string } {
    const norm = normalizeOrganizerCode(raw);
    const fail = new UserError('主催者コードが違うか、期限が切れているか、もう使われています。「使用済み」と出たら、管理者に連絡してください', 401);
    if (!norm) throw fail;
    const hash = this.mac(norm);
    const given = Buffer.from(hash, 'hex');
    const o = this.all().find((x) => {
      if (!x.code) return false;
      const want = Buffer.from(x.code.hash, 'hex');
      return want.length === given.length && timingSafeEqual(want, given);
    });
    if (!o || !o.code || this.now() >= o.code.expiresAt) throw fail;
    if (!this.isWorking(o)) throw new UserError('この主催者の資格は、いま使えません。管理者に連絡してください', 403);
    return { organizer: o, codeHash: hash };
  }

  /** 最初のパスキーを登録する (主催者コードを使い切る) */
  registerFirstPasskey(organizerId: string, codeHash: string, passkey: PasskeyRecord): void {
    this.mutate(organizerId, (o) => {
      if (!o.code || o.code.hash !== codeHash || this.now() >= o.code.expiresAt) throw new UserError('主催者コードが、もう使えません', 401);
      if (o.passkeys.length >= MAX_PASSKEYS) throw new UserError(`パスキーは ${MAX_PASSKEYS} つまでです`, 409);
      delete o.code;
      o.passkeys.push(passkey);
    });
    this.markRevoked(); // 使い切ったコードが、戻したデータで、また使えるようにならないように
  }

  addPasskey(organizerId: string, passkey: PasskeyRecord): void {
    this.mutate(organizerId, (o) => {
      if (o.passkeys.length >= MAX_PASSKEYS) throw new UserError(`パスキーは ${MAX_PASSKEYS} つまでです。使っていないものを消してください`, 409);
      if (o.passkeys.some((p) => p.id === passkey.id)) throw new UserError('このパスキーは、もう登録してあります', 409);
      o.passkeys.push(passkey);
    });
  }

  /** パスキーを消す。最後の 1 つは消せない (消すと、ログインできなくなる) */
  removePasskey(organizerId: string, passkeyId: string): void {
    this.mutate(organizerId, (o) => {
      if (!o.passkeys.some((p) => p.id === passkeyId)) throw new UserError('そのパスキーはありません', 404);
      if (o.passkeys.length <= 1) throw new UserError('最後のパスキーは消せません (ログインできなくなります)。先に、ほかの端末で一時コードを使って、パスキーを作ってください', 409);
      o.passkeys = o.passkeys.filter((p) => p.id !== passkeyId);
    });
    this.markRevoked();
  }

  /** パスキーの ID から、主催者とパスキーを探す */
  findPasskey(credentialId: string): { organizer: OrganizerRecord; passkey: PasskeyRecord } | null {
    for (const o of this.all()) {
      const p = o.passkeys.find((x) => x.id === credentialId);
      if (p) return { organizer: o, passkey: p };
    }
    return null;
  }

  /** パスキーを使った記録 (回数のカウンタ・時刻) */
  touchPasskey(organizerId: string, credentialId: string, counter: number, login: boolean): void {
    this.mutate(organizerId, (o) => {
      const p = o.passkeys.find((x) => x.id === credentialId);
      if (!p) return;
      p.counter = counter;
      p.lastUsedAt = this.now();
      if (login) o.lastLoginAt = this.now();
    });
  }

  setPush(organizerId: string, push: OrganizerPush): void {
    this.mutate(organizerId, (o) => {
      o.push = o.push.filter((p) => p.endpoint !== push.endpoint);
      if (o.push.length >= MAX_ORGANIZER_PUSH) o.push.shift(); // いちばん古いものを外す
      o.push.push(push);
    });
  }

  removePush(organizerId: string, endpoint: string | null): void {
    this.mutate(organizerId, (o) => {
      o.push = endpoint === null ? [] : o.push.filter((p) => p.endpoint !== endpoint);
    });
  }

  /** 送れなかった (もう使えない) 宛先を外す */
  dropPushEndpoint(endpoint: string): void {
    const d = this.load();
    let touched = false;
    for (const o of d.organizers) {
      const before = o.push.length;
      o.push = o.push.filter((p) => p.endpoint !== endpoint);
      if (o.push.length !== before) touched = true;
    }
    if (touched) this.save(d);
  }

  setNotified(organizerId: string, f: (n: NonNullable<OrganizerRecord['notified']>) => void): void {
    this.mutate(organizerId, (o) => {
      o.notified ??= {};
      f(o.notified);
    });
  }

  // ---------------------------------------------------------------- 一時コード (ほかの端末で入る・確かめ直す)

  /** 一時コードを出す。前に出したものは使えなくする。コードそのものは返すだけで、サーバーは HMAC だけを持つ */
  issueDeviceCode(organizerId: string): { code: string; expiresAt: number } {
    const t = this.now();
    for (const [k, v] of this.deviceCodes) if (v.organizerId === organizerId || v.expiresAt <= t) this.deviceCodes.delete(k);
    let s = '';
    for (let i = 0; i < DEVICE_CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    const expiresAt = t + DEVICE_CODE_TTL_MS;
    this.deviceCodes.set(this.mac(`device:${s}`), { organizerId, expiresAt });
    return { code: `${s.slice(0, 4)}-${s.slice(4)}`, expiresAt };
  }

  /** 一時コードを確かめる (使わない)。主催者と、コードの HMAC を返す。違えば UserError */
  checkDeviceCode(raw: unknown): { organizer: OrganizerRecord; codeHash: string } {
    const fail = new UserError('一時コードが違うか、期限 (10 分) が切れているか、もう使われています。ログインしている端末で、新しい一時コードを出してください', 401);
    const norm = normalizeDeviceCode(raw);
    if (!norm) {
      if (normalizeOrganizerCode(raw)) throw new UserError('これは主催者コードです。最初の画面の「主催者コードで登録する」から入れてください', 400);
      throw fail;
    }
    const hash = this.mac(`device:${norm}`);
    const d = this.deviceCodes.get(hash);
    if (!d || d.expiresAt <= this.now()) throw fail;
    const o = this.get(d.organizerId);
    if (!o || !this.isWorking(o)) throw new UserError('この主催者の資格は、いま使えません。管理者に連絡してください', 403);
    return { organizer: o, codeHash: hash };
  }

  /** 一時コードを使い切る (1 回きり)。まだ使えるなら主催者を返す */
  useDeviceCode(codeHash: string): OrganizerRecord {
    const d = this.deviceCodes.get(codeHash);
    this.deviceCodes.delete(codeHash);
    const o = d && d.expiresAt > this.now() ? this.get(d.organizerId) : undefined;
    if (!o) throw new UserError('一時コードが、もう使えません。新しい一時コードを出してください', 401);
    if (!this.isWorking(o)) throw new UserError('この主催者の資格は、いま使えません。管理者に連絡してください', 403);
    return o;
  }

  // ---------------------------------------------------------------- パスキーの確かめ (challenge)

  putChallenge(challenge: string, record: Omit<ChallengeRecord, 'expiresAt'>): void {
    const t = this.now();
    for (const [k, v] of this.challenges) if (v.expiresAt <= t) this.challenges.delete(k);
    if (this.challenges.size >= MAX_CHALLENGES) throw new UserError('いま混み合っています。少し待ってから、もう一度試してください', 429);
    this.challenges.set(challenge, { ...record, expiresAt: t + CHALLENGE_TTL_MS });
  }

  /** challenge を取り出す (1 回きり)。なければ・期限切れなら null */
  takeChallenge(challenge: string | undefined): ChallengeRecord | null {
    if (!challenge) return null;
    const r = this.challenges.get(challenge);
    if (!r) return null;
    this.challenges.delete(challenge);
    return r.expiresAt > this.now() ? r : null;
  }

  // ---------------------------------------------------------------- ログインの証し

  /** ログインの証しを作る。証しそのものは返すだけで、サーバーは HMAC だけを持つ */
  startSession(organizerId: string, stepUp: boolean, viaCode = false): string {
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    this.sessions.set(this.mac(token), { organizerId, createdAt: t, lastActiveAt: t, stepUpUntil: stepUp ? t + STEP_UP_MS : 0, viaCode });
    return token;
  }

  /** 証しの HMAC (確かめ直しの challenge に結びつける) */
  sessionKey(token: string): string {
    return this.mac(token);
  }

  /** 証しを確かめる。使えれば主催者と、確かめ直しが効いているかを返す。使うたびに、操作の時刻を進める */
  authenticate(token: string | undefined): { organizer: OrganizerRecord; stepUp: boolean; viaCode: boolean; key: string } | null {
    if (!token || token.length > 200) return null;
    const key = this.mac(token);
    const s = this.sessions.get(key);
    if (!s) return null;
    const t = this.now();
    if (t - s.createdAt >= SESSION_MAX_MS || t - s.lastActiveAt >= SESSION_IDLE_MS) {
      this.sessions.delete(key);
      return null;
    }
    const o = this.get(s.organizerId);
    if (!o || !this.isWorking(o)) {
      this.sessions.delete(key);
      return null;
    }
    s.lastActiveAt = t;
    return { organizer: o, stepUp: t < s.stepUpUntil, viaCode: s.viaCode, key };
  }

  /** 確かめ直しが済んだ: 5 分続けて効かせる */
  markStepUp(key: string): void {
    const s = this.sessions.get(key);
    if (s) s.stepUpUntil = this.now() + STEP_UP_MS;
  }

  endSession(key: string): void {
    this.sessions.delete(key);
  }

  /** ログインの証しと、出ている一時コードを消す (止めた・消したとき) */
  private dropSessionsOf(organizerId: string): void {
    for (const [k, s] of this.sessions) if (s.organizerId === organizerId) this.sessions.delete(k);
    for (const [k, d] of this.deviceCodes) if (d.organizerId === organizerId) this.deviceCodes.delete(k);
  }

  // ---------------------------------------------------------------- 操作の記録

  record(organizer: OrganizerRecord, action: string, target = '', detail = ''): void {
    const entry: OrganizerAuditEntry = { at: this.now(), organizer: organizer.id, name: organizer.name, action, target: target.slice(0, 100), detail: detail.slice(0, 200) };
    this.store.appendOrganizerAudit(JSON.stringify(entry));
  }

  /** 新しい順の記録。organizerId があれば、その主催者のものだけ */
  audit(limit: number, organizerId?: string): OrganizerAuditEntry[] {
    const out: OrganizerAuditEntry[] = [];
    const lines = this.store.organizerAudit();
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        const e = JSON.parse(lines[i]!) as OrganizerAuditEntry;
        if (organizerId === undefined || e.organizer === organizerId) out.push(e);
      } catch {
        // 壊れた行は飛ばす
      }
    }
    return out;
  }
}
