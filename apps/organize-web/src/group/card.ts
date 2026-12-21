// 参加カード 1 枚ぶん (発行・コードを見る・カードの印刷で使う)
export type Card = { serial: number; nickname: string; code: string; expiresAt: number | null };
