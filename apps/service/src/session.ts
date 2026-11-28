// ログインのセッション。招待コードを確かめたあと、署名つきのクッキーを渡し、以後はそれを使う
// (コードを毎回送らせない)。サーバーに状態を持たないので、再起動しても続けて使える。
//
// 鍵は招待コードの秘密鍵から、用途を分けて作る (同じ鍵をそのまま2つの用途に使わない)。

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LoginKeep } from '@league/invite';

export interface Session {
  userId: string;
  serial: number;
  /** 有効期限 (ms) */
  exp: number;
  /** ログインした時刻 (ms)。「ログアウトさせる」の印と比べる。古い Cookie (この項目がないもの) は 0 */
  iat: number;
}

/** 「ブラウザを閉じるまで」のとき、サーバーでも切る長さ (閉じ忘れても、いつまでも残らないように) */
export const BROWSER_SESSION_CAP_MS = 12 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** ログインを残す長さを、Cookie の有効期限 (ms) と、ブラウザを閉じても残すか、に直す。keep がなければ、既定の日数 */
export function sessionTerms(keep: LoginKeep | undefined, defaultDays: number): { ttlMs: number; persistent: boolean } {
  if (keep === 'browser') return { ttlMs: BROWSER_SESSION_CAP_MS, persistent: false };
  return { ttlMs: (keep ?? defaultDays) * DAY_MS, persistent: true };
}

export const SESSION_COOKIE = 'league_session';

export class SessionSigner {
  private readonly key: Buffer;

  constructor(inviteSecret: string) {
    this.key = createHmac('sha256', Buffer.from(inviteSecret, 'base64')).update('league-session-v1').digest();
  }

  private mac(body: string): Buffer {
    return createHmac('sha256', this.key).update(body).digest();
  }

  sign(s: Session): string {
    const body = Buffer.from(JSON.stringify({ u: s.userId, s: s.serial, e: s.exp, i: s.iat })).toString('base64url');
    return `${body}.${this.mac(body).toString('base64url')}`;
  }

  verify(token: string | undefined, now: number): Session | null {
    if (!token || token.length > 512) return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1), 'base64url');
    const expected = this.mac(body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      // グループは、Cookie に入れない (名前や属性は、変わるし、参加者に見える必要もない。必要なら、通し番号から台帳を引く)
      const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u: unknown; s: unknown; e: unknown; i?: unknown };
      if (typeof v.u !== 'string' || typeof v.s !== 'number' || typeof v.e !== 'number') return null;
      if (now >= v.e) return null;
      return { userId: v.u, serial: v.s, exp: v.e, iat: typeof v.i === 'number' ? v.i : 0 };
    } catch {
      return null;
    }
  }
}

/** Cookie ヘッダーから1つの値を取り出す */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}
