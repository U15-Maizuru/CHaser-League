// ブロック → Python の変換。生成したコードが Python として正しいかも、CPython で確かめる。
import { spawnSync } from 'node:child_process';
import * as Blockly from 'blockly/core';
import { javascriptGenerator } from 'blockly/javascript';
import { afterEach, describe, expect, it } from 'vitest';
import { initBlockly } from './setup';
import { workspaceToPython } from './generators-py';
import { setRomanizer, type Romanizer } from './transliterate';

// 本物の辞書 (kuroshiro + kuromoji、旧版と同じもの) を Node で使うための入れ物。重いので、使うテストだけが作る
let real: Promise<Romanizer> | null = null;
function realRomanizer(): Promise<Romanizer> {
  real ??= (async () => {
    const { default: Kuroshiro } = (await import('kuroshiro')) as unknown as { default: new () => { init(a: unknown): Promise<void>; convert(t: string, o: object): Promise<string> } };
    const { default: Analyzer } = (await import('kuroshiro-analyzer-kuromoji')) as unknown as { default: new () => unknown };
    const k = new Kuroshiro();
    await k.init(new Analyzer());
    return (text) => k.convert(text, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' });
  })();
  return real;
}

async function toPython(blocks: unknown[], variables: unknown[] = []): Promise<string> {
  initBlockly('ja');
  const ws = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks }, variables }, ws);
    return await workspaceToPython(ws);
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
  it('ランダムに動くプログラム (初級)', async () => {
    const code = await toPython([join({ type: 'get_ready', next: { block: { type: 'random_move' } } })]);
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

  it('向き・位置・マスの名前が pyCHaser の名前になる', async () => {
    const code = await toPython([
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

  it('search の位置は数字のまま (旧版と同じ)', async () => {
    const code = await toPython([
      join({
        type: 'search',
        fields: { search: '"top"' },
        next: { block: { type: 'controls_if', inputs: { IF0: { block: { type: 'if_search_value', fields: { map_position: '3', map_item: '3' } } }, DO0: { block: { type: 'get_ready' } } } } },
      }),
    ]);
    expect(code).toContain('if search_info[3] == Item:');
    expect(code).toContain('search_info = player.search(Up)');
  });

  it('発展編: 式のブロックも変換できる', async () => {
    const code = await toPython([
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

  describe('2 バイト文字の変数名・関数名 (ローマ字にする)', () => {
    const setVar = (id: string) => join({ type: 'variables_set', fields: { VAR: { id } }, inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 3 } } } } });

    afterEach(() => setRomanizer(null));

    it('kuroshiro (旧版と同じ辞書) で、ヘボン式のローマ字になる', async () => {
      setRomanizer(await realRomanizer());
      const code = await toPython([setVar('v1')], [{ name: 'てきのかず', id: 'v1' }]);
      expect(code).toContain('global ');
      expect(code).toMatch(/^ +teki_noka_zu = 3$/m); // 辞書の分け方のまま (旧版と同じ)
      expect(code).not.toMatch(/_E[0-9A-F]_/); // 16 進の名前にならない
      expect(compiles(code)).toEqual({ ok: true, stderr: '' });
    });

    it('全角の英数字は、半角にそろえる (「２倍」の 2 バイト文字を含む)', async () => {
      setRomanizer(await realRomanizer());
      const code = await toPython([setVar('v1')], [{ name: 'ｘ２', id: 'v1' }]);
      expect(code).toContain('x2 = 3');
    });

    it('長音の記号 (ō など) は、ふつうの母音に落とす', async () => {
      setRomanizer(await realRomanizer());
      const code = await toPython([setVar('v1')], [{ name: '東京', id: 'v1' }]);
      expect(code).toMatch(/^ +tokyo = 3$/m);
      expect(code).not.toMatch(/ō|ō/);
    });

    it('辞書が使えないときは、全角→半角にそろえるだけで動く (止まらない)', async () => {
      setRomanizer(null);
      const code = await toPython([setVar('v1')], [{ name: 'Ａｂｃ', id: 'v1' }]);
      expect(code).toContain('Abc = 3');
    });

    it('JavaScript 側の名前には、手を加えない', async () => {
      setRomanizer(await realRomanizer());
      initBlockly('ja');
      const ws = new Blockly.Workspace();
      try {
        Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [setVar('v1')] }, variables: [{ name: 'てき', id: 'v1' }] }, ws);
        const js = javascriptGenerator.workspaceToCode(ws);
        expect(js).not.toContain('teki');
      } finally {
        ws.dispose();
      }
    });
  });

  it('待つブロックは time.sleep になる (旧版の wait(n) は pyCHaser にない)', async () => {
    const code = await toPython([join({ type: 'wait', fields: { seconds: 2 } })]);
    expect(code).toContain('import time');
    expect(code).toContain('time.sleep(2)');
    expect(compiles(code)).toEqual({ ok: true, stderr: '' });
  });

  it('ブロックがなければ空', async () => {
    expect(await toPython([])).toBe('');
  });
});
