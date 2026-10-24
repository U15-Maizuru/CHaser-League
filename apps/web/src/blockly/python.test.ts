// ブロック → Python の変換。生成したコードが Python として正しいかも、CPython で確かめる。
import { spawnSync } from 'node:child_process';
import * as Blockly from 'blockly/core';
import { describe, expect, it } from 'vitest';
import { initBlockly } from './setup';
import { workspaceToPython } from './generators-py';

function toPython(blocks: unknown[]): string {
  initBlockly('ja');
  const ws = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks } }, ws);
    return workspaceToPython(ws);
  } finally {
    ws.dispose();
  }
}

const join = (inner: unknown, fields: Record<string, string> = {}) => ({
  type: 'server_join',
  fields: { room_token: 'abc', map_id: 'auto_001', mode: 'auto', name: 'テスト', ...fields },
  inputs: { main_loop_content: { block: { type: 'infinite_loop', inputs: { infinite_loop_content: { block: inner } } } } },
});

// Python の実行ファイル (環境によって python / python3 / py)。なければ、構文の確認だけを飛ばす
function findPython(): string | null {
  for (const cmd of ['python', 'python3', 'py']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return cmd;
  }
  return null;
}
const PYTHON = findPython();

function compiles(code: string): { ok: boolean; stderr: string } {
  if (!PYTHON) return { ok: true, stderr: '' };
  const r = spawnSync(PYTHON, ['-X', 'utf8', '-I', '-c', 'import sys; compile(sys.stdin.buffer.read().decode("utf-8"), "<gen>", "exec")'], { input: Buffer.from(code, 'utf8') });
  return { ok: r.status === 0, stderr: String(r.stderr) };
}

describe('ブロック → Python', () => {
  it('ランダムに動くプログラム (初級)', () => {
    const code = toPython([join({ type: 'get_ready', next: { block: { type: 'random_move' } } })]);
    expect(code).toContain('import argparse');
    expect(code).toContain('from lib.pyCHaser import *');
    expect(code).toContain('import random');
    expect(code).toContain('def main(port, name, host):');
    expect(code).toContain('\n  player = Client(port=port, name=name, host=host)');
    expect(code).toContain('while True:');
    expect(code).toContain('map_info = player.get_ready()');
    expect(code).toContain('player.walk(random.choice(__noblock))');
    expect(code).toContain("parser.add_argument('-n', '--name', default='テスト')");
    expect(compiles(code)).toEqual({ ok: true, stderr: '' });
  });

  it('向き・位置・マスの名前が pyCHaser の名前になる', () => {
    const code = toPython([
      join({
        type: 'get_ready',
        next: {
          block: {
            type: 'controls_if',
            inputs: {
              IF0: { block: { type: 'if_value', fields: { map_position: '1', map_item: '2' } } },
              DO0: { block: { type: 'move_player', fields: { move: '"right"' }, next: { block: { type: 'look', fields: { look: '"left"' } } } } },
            },
            extraState: { elseCount: 1 },
          },
        },
      }),
    ]);
    expect(code).toContain('if map_info[Up] == Block:');
    expect(code).toContain('player.walk(Right)');
    expect(code).toContain('look_info = player.look(Left)');
    expect(compiles(code)).toEqual({ ok: true, stderr: '' });
  });

  it('search の位置は数字のまま (旧版と同じ)', () => {
    const code = toPython([
      join({
        type: 'search',
        fields: { search: '"top"' },
        next: { block: { type: 'controls_if', inputs: { IF0: { block: { type: 'if_search_value', fields: { map_position: '3', map_item: '3' } } }, DO0: { block: { type: 'get_ready' } } } } },
      }),
    ]);
    expect(code).toContain('if search_info[3] == Item:');
    expect(code).toContain('search_info = player.search(Up)');
  });

  it('発展編: 式のブロックも変換できる', () => {
    const code = toPython([
      join({
        type: 'move_player_exp',
        inputs: { move: { block: { type: 'direction4_value', fields: { direction_value: '"bottom"' } } } },
        next: {
          block: {
            type: 'controls_if',
            inputs: {
              IF0: {
                block: {
                  type: 'if_value_exp',
                  inputs: {
                    map_position: { block: { type: 'position9_value', fields: { position_value: '7' } } },
                    map_item: { block: { type: 'item4_value', fields: { item_value: '3' } } },
                  },
                },
              },
              DO0: { block: { type: 'comment_block', fields: { COMMENT: 'アイテムだ！' } } },
            },
          },
        },
      }),
    ]);
    expect(code).toContain('player.walk(Down)');
    expect(code).toContain('if map_info[Down] == Item:');
    expect(code).toContain("pass  # アイテムだ！");
    expect(compiles(code)).toEqual({ ok: true, stderr: '' });
  });

  it('日本語の変数名は、日本語のまま出て、Python として正しい', () => {
    initBlockly('ja');
    const ws = new Blockly.Workspace();
    try {
      Blockly.serialization.workspaces.load(
        {
          blocks: { languageVersion: 0, blocks: [join({ type: 'variables_set', fields: { VAR: { id: 'v1' } }, inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 3 } } } } })] },
          variables: [{ name: 'てきのかず', id: 'v1' }],
        },
        ws,
      );
      const py = workspaceToPython(ws);
      expect(py).toContain('global てきのかず');
      expect(py).toContain('てきのかず = 3');
      expect(compiles(py)).toEqual({ ok: true, stderr: '' });
    } finally {
      ws.dispose();
    }
  });

  it('待つブロックは time.sleep になる (旧版の wait(n) は pyCHaser にない)', () => {
    const code = toPython([join({ type: 'wait', fields: { seconds: 2 } })]);
    expect(code).toContain('import time');
    expect(code).toContain('time.sleep(2)');
    expect(compiles(code)).toEqual({ ok: true, stderr: '' });
  });

  it('ブロックがなければ空', () => {
    expect(toPython([])).toBe('');
  });
});
