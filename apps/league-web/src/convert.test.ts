// Blockly CHaser の「作る」で保存したブロックのファイルを、リーグの画面と同じ変換で JavaScript にし、
// リーグの driver で実際に試合ができることを確かめる (Blockly CHaser の生成するコードと、リーグの実行環境の約束)。
// Bot はテスト用に自分で組んだものだけなので、隔離なし (sandbox: 'none') で動かす。

import fs from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { playMatch } from '@league/driver';
import { generateLeagueMap } from '@league/referee';
import { ConvertError, fileToProgram } from './convert';

const FIXTURES = path.resolve(__dirname, '../../../packages/driver/fixtures');

/** ずっと「準備 → 上に動く」を繰り返す Bot (Blockly CHaser の保存形式: Blockly の JSON 状態) */
const PROGRAM = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'infinite_loop',
        x: 20,
        y: 20,
        inputs: {
          infinite_loop_content: {
            block: { type: 'get_ready', next: { block: { type: 'move_player', fields: { move: '"top"' } } } },
          },
        },
      },
    ],
  },
};

const blch = (): File => {
  const zipped = zipSync({ 'program.json': strToU8(JSON.stringify(PROGRAM)), 'info.json': strToU8('{"version":"3.0.0-alpha.0"}') });
  return new File([new Uint8Array(zipped)], 'bot.blch');
};

describe('提出するファイルの変換', () => {
  it('.blch (ブロックのファイル) を JavaScript にする。ブロックの強調の呼び出しは入らない', async () => {
    const p = await fileToProgram(blch(), 'ja');
    expect(p.language).toBe('javascript');
    expect(p.source).toContain('get_ready()');
    expect(p.source).toContain('move_player("top")');
    expect(p.source).not.toContain('highlightBlock');
  });

  it('変換した JavaScript で、リーグの試合が最後までできる (反則・異常終了にならない)', async () => {
    const p = await fileToProgram(blch(), 'ja');
    const r = await playMatch({
      map: generateLeagueMap(12345),
      cool: { language: 'javascript', source: p.source, name: 'blocks' },
      hot: { language: 'javascript', source: fs.readFileSync(path.join(FIXTURES, 'blockly_random.js'), 'utf8'), name: 'random' },
      sandbox: 'none',
    });
    expect(['violation', 'timeout', 'crash']).not.toContain(r.result.reason);
    expect(r.record.entries.length).toBeGreaterThan(2);
  }, 60_000);

  it('.py はそのまま Python として出す', async () => {
    const p = await fileToProgram(new File(['print(1)\n'], 'bot.py'), 'ja');
    expect(p).toEqual({ language: 'python', source: 'print(1)\n' });
  });

  it('知らない形式や、空のブロックのファイルは断る', async () => {
    await expect(fileToProgram(new File(['x'], 'bot.txt'), 'ja')).rejects.toBeInstanceOf(ConvertError);
    const empty = new File([JSON.stringify({ blocks: { languageVersion: 0, blocks: [] } })], 'empty.json');
    await expect(fileToProgram(empty, 'ja')).rejects.toBeInstanceOf(ConvertError);
  });
});
