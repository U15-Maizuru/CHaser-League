// 参加ブロックの「マップ」は、ブロックを作る (読み込む) 時点の選択肢で決まる。
// Create 画面が、ルーム一覧の取得を待ってからワークスペースを作るのは、この性質のため。
import * as Blockly from 'blockly/core';
import { expect, it } from 'vitest';
import { initBlockly, setRoomsForJoinBlock } from './setup';

const JOIN = { type: 'server_join', fields: { room_token: 'abc', map_id: 'auto_002', mode: 'auto', name: 'x' } };

/** 保存済みのプログラム (参加ブロック 1 つ) を、新しいワークスペースに読み込んで、マップの値を返す */
function restoredMap(): string | null {
  const ws = new Blockly.Workspace();
  Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [JOIN] } }, ws);
  const value = ws.getBlocksByType('server_join', false)[0]!.getFieldValue('map_id');
  ws.dispose();
  return value;
}

/** 参加ブロックを 1 つ置いて、マップの値を返す */
function placedMap(): string | null {
  const ws = new Blockly.Workspace();
  const value = ws.newBlock('server_join').getFieldValue('map_id');
  ws.dispose();
  return value;
}

it('一覧が届く前は、置いたブロックも復元した保存値も、マップが空 (「読み込み中」) になる。届いたあとなら、先頭と保存値が入る', () => {
  initBlockly('ja');

  expect(placedMap()).toBe('');
  expect(restoredMap()).toBe('');

  setRoomsForJoinBlock([
    { id: 'auto_001', name: 'マップ1', cpu: {} },
    { id: 'auto_002', name: 'マップ2', cpu: {} },
  ]);

  expect(placedMap()).toBe('auto_001');
  expect(restoredMap()).toBe('auto_002');
});
