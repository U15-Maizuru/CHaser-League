// 管理に使うスマホの登録 (ペアリング)。管理の合言葉はスマホに置かず、PC の管理アプリが出す、短い期限・1 回きりのコードで、
// そのスマホだけの資格 (クッキー) を渡す。資格では、スマホ用の API (/api/mobile) の、決まった操作だけができる。
//
//   - 登録は 5 台まで。一覧・解除は、管理アプリ (管理の合言葉) から
//   - クッキーの値は `<端末の ID>.<秘密>`。サーバーは、秘密の HMAC だけを持つ (台帳が漏れても、資格は作れない)
//   - 秘密は 256 ビットの乱数。固定のパスワードがないので、総当たりの対象にならない
//   - スマホからの操作は、記録に残す (どの端末が、何をしたか)

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { UserError } from './errors.js';
import type { DeviceRecord, FileStore } from './store.js';

export const DEVICE_COOKIE = 'league_mobile';
export const MAX_DEVICES = 5;
/** ペアリングのコードの有効時間 */
export const PAIR_TTL_MS = 10 * 60_000;
/** 同時に有効にしておけるコードの数 */
const MAX_PENDING_CODES = 5;
/** 最後に使った時刻を書き直す間隔 (ディスクへの書き込みを減らす) */
const SEEN_WRITE_MS = 10 * 60_000;
const NAME_MAX = 30;

export interface DeviceView {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  /** 通知を受け取る設定になっているか */
  pushEnabled: boolean;
  /** バックアップから戻したので、管理者が再開するまで止めている */
  held: boolean;
}

export interface AuditEntry {
  at: number;
  device: string;
  name: string;
  action: string;
  detail: string;
}

const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');

/** 端末の名前を整える (制御文字を除き、長さを切る)。空なら既定 */
export function cleanDeviceName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX) : '';
  return text || 'スマホ';
}

export class DeviceRegistry {
  private readonly key: Buffer;
  /** コードのハッシュ → 期限 (ms)。メモリだけ (再起動で消える。10 分しか持たないので問題ない) */
  private readonly codes = new Map<string, number>();
  /** 最後にスマホを解除した時刻。メモリだけ */
  private removedAt: number | null = null;

  constructor(
    private readonly store: FileStore,
    inviteSecret: string,
    private readonly now: () => number,
  ) {
    // 鍵は参加コードの秘密鍵から、用途を分けて作る (同じ鍵をそのまま、ほかの用途に使わない)
    this.key = createHmac('sha256', Buffer.from(inviteSecret, 'base64')).update('league-mobile-v1').digest();
  }

  private mac(secret: string): string {
    return createHmac('sha256', this.key).update(secret).digest('hex');
  }

  private purgeCodes(): void {
    const t = this.now();
    for (const [k, exp] of this.codes) if (exp <= t) this.codes.delete(k);
  }

  // ---------------------------------------------------------------- ペアリング

  /** ペアリングのコードを作る (管理の合言葉で呼ぶ)。1 回しか使えず、10 分で切れる */
  createPairCode(): { code: string; expiresAt: number } {
    this.purgeCodes();
    if (this.store.loadDevices().devices.length >= MAX_DEVICES) {
      throw new UserError(`登録できるスマホは ${MAX_DEVICES} 台までです。使っていないものを解除してください`, 409);
    }
    if (this.codes.size >= MAX_PENDING_CODES) throw new UserError('使われていないコードが多すぎます。10 分待つか、先に使ってください', 429);
    const code = randomBytes(15).toString('base64url');
    const expiresAt = this.now() + PAIR_TTL_MS;
    this.codes.set(sha256(code), expiresAt);
    return { code, expiresAt };
  }

  /** コードと引き換えに、端末を登録する。クッキーに入れる値を返す。コードは使い捨て */
  pair(code: unknown, name: unknown): { cookie: string; device: DeviceView } {
    this.purgeCodes();
    const hash = typeof code === 'string' && code.length <= 64 ? sha256(code) : '';
    if (!hash || !this.codes.delete(hash)) throw new UserError('コードが正しくないか、期限が切れています。PC の管理アプリで、新しいコードを出してください', 401);
    const stored = this.store.loadDevices();
    if (stored.devices.length >= MAX_DEVICES) throw new UserError(`登録できるスマホは ${MAX_DEVICES} 台までです`, 409);
    const id = randomBytes(6).toString('hex');
    const secret = randomBytes(32).toString('base64url');
    const t = this.now();
    const device: DeviceRecord = { id, name: cleanDeviceName(name), secretHash: this.mac(secret), createdAt: t, lastSeenAt: t };
    stored.devices.push(device);
    this.store.saveDevices(stored);
    return { cookie: `${id}.${secret}`, device: this.view(device) };
  }

  // ---------------------------------------------------------------- 資格の確認

  /** クッキーの値から、端末を調べる。登録されていなければ null */
  authenticate(cookie: string | undefined): DeviceRecord | null {
    if (!cookie || cookie.length > 200) return null;
    const dot = cookie.indexOf('.');
    if (dot <= 0) return null;
    const id = cookie.slice(0, dot);
    const secret = cookie.slice(dot + 1);
    const stored = this.store.loadDevices();
    const device = stored.devices.find((d) => d.id === id);
    if (!device) return null;
    const given = Buffer.from(this.mac(secret), 'hex');
    const expected = Buffer.from(device.secretHash, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const t = this.now();
    if (t - device.lastSeenAt >= SEEN_WRITE_MS) {
      device.lastSeenAt = t;
      this.store.saveDevices(stored);
    }
    return device;
  }

  // ---------------------------------------------------------------- 一覧・解除

  private view(d: DeviceRecord): DeviceView {
    return { id: d.id, name: d.name, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, pushEnabled: d.push !== undefined, held: d.heldAfterRestore !== undefined };
  }

  list(): DeviceView[] {
    return this.store.loadDevices().devices.map((d) => this.view(d));
  }

  /** 端末を解除する (資格は、すぐに使えなくなる)。解除したかどうかを返す */
  remove(id: string): boolean {
    const stored = this.store.loadDevices();
    const next = stored.devices.filter((d) => d.id !== id);
    if (next.length === stored.devices.length) return false;
    this.store.saveDevices({ version: 1, devices: next });
    this.removedAt = this.now();
    return true;
  }

  /**
   * 最後にスマホを解除した時刻 (起動してから解除していなければ null)。保守プログラムと管理アプリは、これが変わったら、
   * 間隔に関係なくバックアップを取り直す。いちばん新しいバックアップに、解除したスマホを残さないため (backup.ts)
   */
  lastRemovedAt(): number | null {
    return this.removedAt;
  }

  /** 戻したあとに止めていたスマホを、また使えるようにする (管理者が見直したあと)。再開したかどうかを返す */
  resume(id: string): boolean {
    const stored = this.store.loadDevices();
    const d = stored.devices.find((x) => x.id === id);
    if (!d) return false;
    delete d.heldAfterRestore;
    this.store.saveDevices(stored);
    return true;
  }

  // ---------------------------------------------------------------- 通知の宛先

  setPush(id: string, push: DeviceRecord['push'] | null): void {
    const stored = this.store.loadDevices();
    const d = stored.devices.find((x) => x.id === id);
    if (!d) return;
    if (push) d.push = push;
    else delete d.push;
    this.store.saveDevices(stored);
  }

  /** 通知を受け取る端末 (id と宛先) */
  pushTargets(): { id: string; push: NonNullable<DeviceRecord['push']> }[] {
    return this.store
      .loadDevices()
      .devices.flatMap((d) => (d.push && d.heldAfterRestore === undefined ? [{ id: d.id, push: d.push }] : []));
  }

  // ---------------------------------------------------------------- 操作の記録

  record(device: DeviceRecord, action: string, detail = ''): void {
    const entry: AuditEntry = { at: this.now(), device: device.id, name: device.name, action, detail: detail.slice(0, 200) };
    this.store.appendAudit(JSON.stringify(entry));
  }

  /** 新しい順の最近の記録 */
  recent(limit: number): AuditEntry[] {
    const out: AuditEntry[] = [];
    for (const line of this.store.recentAudit(Math.min(Math.max(1, Math.floor(limit)), 200))) {
      try {
        out.push(JSON.parse(line) as AuditEntry);
      } catch {
        // 壊れた行は飛ばす
      }
    }
    return out;
  }
}
