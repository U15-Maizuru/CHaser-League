// Socket.io イベントの入力確認とレート制限 (旧版 tool/socket_guard.js の移植)

import type { Direction, Side } from '@blockly-chaser/engine';

export const DIRECTIONS: readonly Direction[] = ['top', 'bottom', 'left', 'right'];
export const CHARAS: readonly Side[] = ['cool', 'hot'];
export const MAX_NAME_LENGTH = 32;

/** 1ソケットあたりの受付上限 (1つの window 内) */
const RATE_LIMIT_COUNT = 50;
const RATE_LIMIT_WINDOW_MS = 1000;

export const isDirection = (v: unknown): v is Direction => DIRECTIONS.includes(v as Direction);
export const isChara = (v: unknown): v is Side => CHARAS.includes(v as Side);

/** 表示名を文字列に揃え、制御文字を除いて長さを制限する。文字列でなければ fallback を返す */
export function sanitizeName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME_LENGTH);
  return cleaned === '' ? fallback : cleaned;
}

/** msg.key が示すマッチの room_id と msg.room_id が一致するか。room_id が文字列でなければ一致とみなさない */
export function ownsMatchRoom(matchRooms: ReadonlyMap<string, string>, msg: unknown): msg is { room_id: string; key: string } {
  if (!msg || typeof msg !== 'object') return false;
  const { room_id, key } = msg as { room_id?: unknown; key?: unknown };
  return typeof room_id === 'string' && typeof key === 'string' && matchRooms.get(key) === room_id;
}

export interface RateLimiter {
  allow(key: string): boolean;
  forget(key: string): void;
}

/** キーごとに、一定時間内の受付回数を数える。上限を超えたら allow() が false を返す */
export function createRateLimiter(opt: { limit?: number; windowMs?: number; now?: () => number } = {}): RateLimiter {
  const limit = opt.limit ?? RATE_LIMIT_COUNT;
  const windowMs = opt.windowMs ?? RATE_LIMIT_WINDOW_MS;
  const now = opt.now ?? Date.now;
  const counters = new Map<string, { start: number; count: number }>();
  return {
    allow(key) {
      const current = now();
      let entry = counters.get(key);
      if (!entry || current - entry.start >= windowMs) {
        entry = { start: current, count: 0 };
        counters.set(key, entry);
      }
      entry.count += 1;
      return entry.count <= limit;
    },
    forget(key) {
      counters.delete(key);
    },
  };
}
