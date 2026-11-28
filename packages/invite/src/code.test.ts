import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { serialOfUserId } from './client-format.ts';
import { DAY_MS, deriveCode, expiryDayOf, expiryEndMs, formatCode, normalizeCode, userIdOf } from './code.ts';

const SECRET = randomBytes(32);
const OTHER_SECRET = randomBytes(32);

describe('期限と ID', () => {
  it('期限の日数は、日本時間の日付。その日の終わり (24:00) まで使える', () => {
    const day = expiryDayOf(Date.UTC(2026, 10, 16, 3, 0)); // 2026-11-16 12:00 JST
    expect(expiryEndMs(day) - Date.UTC(2026, 10, 16, 3, 0)).toBe(12 * 3_600_000);
    expect(expiryEndMs(day + 1) - expiryEndMs(day)).toBe(DAY_MS);
  });

  it('ユーザー ID は、通し番号から決まる', () => {
    expect(userIdOf(1)).toBe('u00001');
    expect(userIdOf(1)).not.toBe(userIdOf(2));
  });

  it('ユーザー ID から、通し番号に戻せる。形が違うものは null', () => {
    for (const n of [1, 36, 12345, 0xffffff]) expect(serialOfUserId(userIdOf(n))).toBe(n);
    for (const bad of ['', 'u1', 'x00001', 'u0000A', 'u-0001', 'u000001']) expect(serialOfUserId(bad), bad).toBeNull();
  });
});

describe('コード (deriveCode)', () => {
  it('通し番号と秘密鍵で決まる。同じ入力は同じコード。別の番号・別の鍵は別のコード。10文字', () => {
    const a = deriveCode(1, SECRET);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(deriveCode(1, SECRET)).toBe(a);
    expect(deriveCode(2, SECRET)).not.toBe(a);
    expect(deriveCode(1, OTHER_SECRET)).not.toBe(a);
  });

  it('1 万個作っても、ぶつからない', () => {
    const seen = new Set<string>();
    for (let i = 1; i <= 10_000; i++) seen.add(deriveCode(i, SECRET));
    expect(seen.size).toBe(10_000);
  });

  it('入力は、小文字・ハイフン・空白・O→0・I/L→1 を吸収する。10文字でなければ null', () => {
    const c = deriveCode(7, SECRET);
    expect(formatCode(c)).toMatch(/^.{5}-.{5}$/);
    expect(normalizeCode(formatCode(c).toLowerCase())).toBe(c);
    expect(normalizeCode(' 0O1I-LA2b3C ')).toBe('00111A2B3C');
    expect(normalizeCode('ABCDE')).toBeNull();
    expect(normalizeCode('ABCDEFGHJKM')).toBeNull();
    expect(normalizeCode('0123-4567-89AB-CDEF')).toBeNull();
  });

  it('鍵が短い・通し番号が不正なら、作れない', () => {
    expect(() => deriveCode(1, 'short')).toThrow();
    expect(() => deriveCode(0, SECRET)).toThrow();
  });
});
