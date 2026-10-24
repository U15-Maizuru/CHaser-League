// ルーム一覧を、ロビーで見せる単位 (マップ) にまとめる。
// 旧版と同じく、CPU 付きの auto_* とその vs_* 版を1つのマップとして扱い、CPU 版のない vs_* は単独で出す。

import type { RoomSummary } from './api';
import { t } from '../i18n';

export interface MapEntry {
  /** 一覧に出す名前や大きさの元になるルーム */
  room: RoomSummary;
  cpuId: string | null;
  vsId: string | null;
}

const VS_PREFIX = /^vs_/;
const AUTO_PREFIX = /^auto_/;

export interface GroupedRooms {
  /** 用意されているマップ */
  presets: MapEntry[];
  /** アップロードされたルーム */
  uploads: MapEntry[];
}

export function groupRooms(rooms: RoomSummary[]): GroupedRooms {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const presets: MapEntry[] = [];
  const uploads: MapEntry[] = [];
  for (const r of rooms) {
    if (r.id.includes('?') || r.name.includes('room_onetime')) continue;
    if (r.id.startsWith('upload_')) {
      uploads.push({ room: r, cpuId: r.cpu ? r.id : null, vsId: r.cpu ? null : r.id });
    } else if (r.cpu) {
      const vs = r.id.replace(AUTO_PREFIX, 'vs_');
      presets.push({ room: r, cpuId: r.id, vsId: byId.has(vs) && vs !== r.id ? vs : null });
    } else if (VS_PREFIX.test(r.id) && !byId.has(r.id.replace(VS_PREFIX, 'auto_'))) {
      presets.push({ room: r, cpuId: null, vsId: r.id });
    }
  }
  return { presets, uploads };
}

/** CPU の強さ (旧版 chaser/cpu_level_table.js の1〜5段階) */
export const CPU_LEVELS = [
  { value: 1, label: t("とても易しい") },
  { value: 2, label: t("易しい") },
  { value: 3, label: t("普通") },
  { value: 4, label: t("難しい") },
  { value: 5, label: t("とても難しい") },
] as const;

export const DEFAULT_CPU_LEVEL = 3;

/** 合言葉。空なら乱数で作る (部屋の内部キーに使うので ASCII のみ) */
export function normalizeToken(input: string): string {
  const ascii = input.replace(/[^\x21-\x7E]/g, '').replace(/[?&#=/\s]/g, '');
  return ascii || Math.random().toString(36).slice(2, 10);
}
