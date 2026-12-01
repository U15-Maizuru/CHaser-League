// 一括発行の、ニックネームの並びを作る (画面に依存しない)

/** 1行1人のニックネームを、空行を除いて並べる */
export function parseLabels(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 仮IDの並び: 頭文字 + 番号 (0 でそろえる。2 桁以上)。例: 頭文字「A-」・1 から 30 → A-01 … A-30 */
export function tempLabels(prefix: string, count: number, start: number): string[] {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(start) || start < 0) return [];
  const width = Math.max(2, String(start + count - 1).length);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(width, '0')}`);
}
