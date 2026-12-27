// 知らせた時刻の覚え書き (alerts.json)。Electron に依存しない。
// 起動し直しても、同じことを何度も知らせないためのもの。読めない・書けないときは、覚えていないものとして動く

import fs from 'node:fs';
import type { AlertMemory } from '@league/ops';

/** key: 何を知らせたか (呼ぶたびに決める。サーバーの URL が変わったら、別のものとして覚える) */
export function alertMemory(file: string, key: () => string): AlertMemory {
  const read = (): Record<string, number> => {
    try {
      const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      return data !== null && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, number>) : {};
    } catch {
      return {};
    }
  };
  // 書けない PC でも、起動しているあいだは覚えておく
  const kept = new Map<string, number | null>();
  return {
    load: () => {
      const k = key();
      if (kept.has(k)) return kept.get(k)!;
      const v = read()[k];
      return typeof v === 'number' ? v : null;
    },
    save: (at) => {
      const k = key();
      kept.set(k, at);
      const data = read();
      if (at === null) delete data[k];
      else data[k] = at;
      try {
        fs.writeFileSync(file, JSON.stringify(data));
      } catch {
        // 書けなくても、通知は続ける
      }
    },
  };
}
