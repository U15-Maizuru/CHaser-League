// 端末に出す表 (列をそろえる)。日本語の文字は、半角 2 つぶんの幅で数える。管理 API の CLI (remote.ts) で使う。

function displayWidth(s: string): number {
  return [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
}

/** 1 行目を見出しとして、列をそろえた表にする。各行の最後に改行をつける */
export function table(rows: string[][]): string {
  const cols = rows[0]!.map((_, i) => Math.max(...rows.map((r) => displayWidth(r[i] ?? ''))));
  return rows.map((r) => r.map((c, i) => c + ' '.repeat(cols[i]! - displayWidth(c))).join('  ').trimEnd()).join('\n') + '\n';
}
