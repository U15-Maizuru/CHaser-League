import { t } from '../i18n';
export interface RoomSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  turns: number;
  randomMap: boolean;
  cpu: { turn: 'cool' | 'hot'; level: number | string } | null;
  seats: { cool: { taken: boolean; name: string }; hot: { taken: boolean; name: string } };
  inMatch: boolean;
}

export interface RoomDetail extends RoomSummary {
  /** 固定マップのときだけ。0=床 2=ブロック 3=アイテム */
  map: { cells: number[][]; cool: { x: number; y: number } | null; hot: { x: number; y: number } | null } | null;
}

export async function fetchRooms(): Promise<RoomSummary[]> {
  const res = await fetch('/api/rooms');
  if (!res.ok) throw new Error(t("ルーム一覧を取得できませんでした"));
  return res.json();
}

export async function fetchRoom(id: string): Promise<RoomDetail | null> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(id)}`);
  return res.ok ? res.json() : null;
}

export type UploadResult = { ok: true; room_id: string; shortCode: string } | { ok: false; errors: string[] };

export async function uploadMap(json: unknown): Promise<UploadResult> {
  try {
    const res = await fetch('/api/upload-map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
    return await res.json();
  } catch {
    return { ok: false, errors: ['サーバーにつながりませんでした'] };
  }
}
