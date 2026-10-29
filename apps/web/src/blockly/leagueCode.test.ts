// 「作る」の画面からリーグに出すコード (generateDisplayCode) が、リーグの画面で .blch を変換したコード (programFileToCode) と、
// 同じになること。どちらから出しても、リーグが同じプログラムを動かす。ブロックの強調 (highlightBlock) は、どちらにも入らない。
import * as Blockly from 'blockly/core';
import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { exportBlch } from './files';
import { programFileToCode } from './headless';
import { generateDisplayCode, generateRunnableCode, initBlockly } from './setup';

/** ずっと「準備 → 上に動く」を繰り返す Bot (Blockly の JSON 状態) */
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

describe('リーグに出すコード', () => {
  it('編集画面のブロックから作ったコードは、.blch を変換したコードと同じ (強調の呼び出しなし)', async () => {
    initBlockly('ja');
    const ws = new Blockly.Workspace();
    try {
      Blockly.serialization.workspaces.load(PROGRAM, ws);
      const fromEditor = generateDisplayCode(ws);
      const zip = await exportBlch(ws);
      const fromFile = await programFileToCode(new File([new Uint8Array(zip)], 'bot.blch'), 'ja');
      // .blch に入れた program.js (参加アプリが動かすもの) も、同じコード
      expect(new TextDecoder().decode(unzipSync(zip)['program.js'])).toBe(fromFile);
      expect(fromEditor).toBe(fromFile);
      expect(fromEditor).toContain('get_ready()');
      expect(fromEditor).not.toContain('highlightBlock');
      // 実行用のコードは、強調の呼び出しが入る (リーグに出すのは、こちらではない)
      expect(generateRunnableCode(ws)).toContain('highlightBlock');
      // 実行用のあとでも、出すコードに強調が残らない (生成器の設定を戻している)
      expect(generateDisplayCode(ws)).toBe(fromFile);
    } finally {
      ws.dispose();
    }
  });

  it('ブロックがなければ、空のコード (ダイアログが「ブロックがありません」と伝える)', () => {
    initBlockly('ja');
    const ws = new Blockly.Workspace();
    try {
      expect(generateDisplayCode(ws).trim()).toBe('');
    } finally {
      ws.dispose();
    }
  });
});
