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

export async function fetchRooms(): Promise<RoomSummary[]> {
  const res = await fetch('/api/rooms');
  if (!res.ok) throw new Error('ルーム一覧を取得できませんでした');
  return res.json();
}
