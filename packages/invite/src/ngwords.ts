// NG ワードの表の読み込み (Node 専用: ファイルを読む)。表は Blockly CHaser のもの (apps/server/ng_words.json) を、そのまま使う。

import fs from 'node:fs';
import path from 'node:path';
import { normalizeForMatch } from './label.ts';

/** Blockly CHaser の NG ワードの表 */
export const BLOCKLY_CHASER_NG_WORDS_FILE = path.resolve(import.meta.dirname, '../../../apps/server/ng_words.json');

/**
 * NG ワードを読んで、比較用に正規化して返す。file を省略すると Blockly CHaser の表 (あれば)。
 * .json なら文字列の配列、それ以外は1行1語のテキスト
 */
export function loadNgWords(file?: string): string[] {
  const target = file ?? (fs.existsSync(BLOCKLY_CHASER_NG_WORDS_FILE) ? BLOCKLY_CHASER_NG_WORDS_FILE : undefined);
  if (!target) return [];
  const raw = fs.readFileSync(target, 'utf8');
  const words: unknown = target.endsWith('.json') ? JSON.parse(raw) : raw.split(/\r?\n/);
  if (!Array.isArray(words)) throw new Error(`NG ワードの形式が正しくありません: ${target}`);
  return words
    .filter((w): w is string => typeof w === 'string')
    .map((w) => normalizeForMatch(w.trim()))
    .filter(Boolean);
}
