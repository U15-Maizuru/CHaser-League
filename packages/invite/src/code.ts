// 招待コードの作成と、期限・通し番号の扱い。ユーザーごとに別のコードを発行する (サーバーが発行する)。
//
// 形式: 10文字 (XXXXX-XXXXX)。50 ビットを、Crockford の base32 にしたもの。
//   通し番号から、サーバーだけが持つ秘密鍵で決まるランダムな値 (deriveCode)。コードそのものは、台帳に残さない。
//   通し番号・期限・グループ・ニックネームは、サーバーの台帳にある。コードには入れない (個人情報も入れない)。
//   期限を延ばしても、コードは変わらない。
//
// サーバーは、コードを台帳で引いて確かめる。当てずっぽうが当たる確率は、1 回あたり (発行済みの数 ÷ 2^50)。
// それでも、確認する側のサーバーで、試行回数の制限 (IP ごと・時間あたり) を必ずかけること。
//
// 注意: コードは「合言葉」と同じで、知っている人はそのユーザーとして振る舞える。

import { createHmac } from 'node:crypto';
import { userIdOfSerial } from './client-format.ts';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // I L O U を使わない (Crockford)
const CODE_CHARS = 10;

export const DAY_MS = 86_400_000;
/** 期限の日数の基準: 2025-01-01 の日本時間 0時 */
const EPOCH_JST_MS = Date.UTC(2025, 0, 1) - 9 * 3_600_000;
export const MAX_SERIAL = 0xffffff;

/**
 * 一般参加 (だれでも「参加する」で入る) で作るコードのグループ (前は、公開申請)。台帳に、いつも固定の記録として入っている
 * (名前の付け直し・削除はできない)。一括発行でグループを指定しないときも、ここに入る
 */
export const PUBLIC_APPLY_GROUP = 0;
export const PUBLIC_APPLY_GROUP_NAME = '一般参加';
/** 前の名前 (公開申請 → すぐ参加 → いまの名前)。台帳を読むときに、いまの名前に直す */
export const LEGACY_PUBLIC_APPLY_GROUP_NAMES: readonly string[] = ['公開申請', 'すぐ参加'];

export type VerifyFailure = 'format' | 'signature' | 'expired' | 'revoked' | 'not-issued';

export type VerifyResult = { ok: true; serial: number; expiryDay: number | null; expiresAt: number | null; userId: string } | { ok: false; reason: VerifyFailure };

/** 日本時間の日付 (ms) → 期限の日数 */
export function expiryDayOf(ms: number): number {
  return Math.floor((ms - EPOCH_JST_MS) / DAY_MS);
}

/** 期限の日数 → その日の終わり (日本時間 24:00) の時刻 (ms)。この時刻になると使えなくなる */
export function expiryEndMs(expiryDay: number): number {
  return EPOCH_JST_MS + (expiryDay + 1) * DAY_MS;
}

/** ユーザーの識別子。コード1つにつき1ユーザー (画面でも使うので、client-format.ts にある) */
export const userIdOf = userIdOfSerial;

function checkSecret(secret: Buffer | string): Buffer {
  const key = typeof secret === 'string' ? Buffer.from(secret, 'base64') : secret;
  if (key.length < 32) throw new Error('秘密鍵が短すぎます (32バイト以上。`secret` コマンドで作ってください)');
  return key;
}

function toBase32(bytes: Uint8Array): string {
  let out = '';
  let value = 0;
  let bits = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** 入力されたコードを正規化する。小文字・ハイフン・空白・紛らわしい文字 (O→0、I/L→1) を吸収する。10文字でなければ null */
export function normalizeCode(text: string): string | null {
  if (typeof text !== 'string' || text.length > 64) return null;
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(s) ? s : null;
}

/** 5文字ずつハイフンで区切る */
export function formatCode(normalized: string): string {
  return `${normalized.slice(0, 5)}-${normalized.slice(5)}`;
}

/** 通し番号から、コード (区切りなし 10 文字) を作る。秘密鍵がなければ作れないので、台帳にコードは残さない */
export function deriveCode(serial: number, secret: Buffer | string): string {
  if (!Number.isInteger(serial) || serial < 1) throw new Error('通し番号が正しくありません');
  const key = checkSecret(secret);
  const digest = createHmac('sha256', key).update(`league-invite-v2\u0000${serial}`).digest();
  return toBase32(digest.subarray(0, 7)).slice(0, CODE_CHARS);
}
