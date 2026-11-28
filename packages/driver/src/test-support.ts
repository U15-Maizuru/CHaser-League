// テスト用の補助。本番のコードからは使わない。
import fs from 'node:fs';
import path from 'node:path';
import type { ParsedMap, Side } from '@blockly-chaser/engine';
import { Match } from '@league/referee';
import type { BotSpec } from './bot.js';

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures');

/** fixtures/ のプログラムを読み込む */
export function fixture(name: string): BotSpec {
  const language = name.endsWith('.js') ? 'javascript' : 'python';
  return { language, source: fs.readFileSync(path.join(FIXTURES, name), 'utf8'), name };
}

/** テンプレートのプログラム (上が空きなら上へ、そうでなければ右へ) を、審判を直接叩いて再現する */
export function emulateTemplate(map: ParsedMap): Match {
  const m = new Match(map);
  let side: Side = 'cool';
  while (!m.status().over) {
    const ready = m.step(side, 'gr');
    if (!ready.ok) break;
    const cells = ready.values.slice(1);
    m.step(side, cells[1] !== 2 ? 'wu' : 'wr'); // Up=1, Block=2
    side = side === 'cool' ? 'hot' : 'cool';
  }
  return m;
}
