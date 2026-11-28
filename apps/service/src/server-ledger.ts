// サーバーが発行した招待コードの台帳。HTTP には依存しない。
//
// 台帳には、コードも秘密鍵も入らない (通し番号・ニックネーム・グループ・期限・失効の記録だけ)。コードは、秘密鍵と台帳から作り直す。
// ログインのとき、入力されたコードを、ここで引いて確かめる (verifyCode)。

import { deriveCode, expiryEndMs, normalizeCode, userIdOf, type Ledger, type LedgerEntry } from '@league/invite';
import type { FileStore } from './store.js';

export type VerifyFailure = 'format' | 'not-issued' | 'expired' | 'revoked';

export type VerifyResult =
  | { ok: true; serial: number; userId: string; expiresAt: number | null }
  | { ok: false; reason: VerifyFailure };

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
    const expiresAt = this.expiresAt(e);
    if (expiresAt !== null && this.now() >= expiresAt) return { ok: false, reason: 'expired' };
    if (e.revokedAt !== undefined) return { ok: false, reason: 'revoked' };
    return { ok: true, serial: e.serial, userId: userIdOf(e.serial), expiresAt };
  }

  entry(serial: number): LedgerEntry | undefined {
    return this.entries.get(serial);
  }

  isRevoked(serial: number): boolean {
    return this.entries.get(serial)?.revokedAt !== undefined;
  }

  /** ニックネーム (ランキングに出る名前)。台帳になければ null */
  labelOf(serial: number): string | null {
    return this.entries.get(serial)?.label ?? null;
  }

  /** 有効期限 (ms。この時刻になると使えなくなる)。期限なしは null */
  expiresAt(e: LedgerEntry): number | null {
    return e.expiryDay === null ? null : expiryEndMs(e.expiryDay);
  }
}
