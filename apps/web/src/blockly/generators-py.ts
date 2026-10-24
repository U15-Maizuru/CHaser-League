// ブロック → Python (旧版 public/javascripts/generators/python_chaser.js の移植)。
// 出力は pyCHaser (lib/pyCHaser.py) を使う、サーバー接続用の Python プログラム。
// 旧版との違い:
//   - 変数名・関数名の 2 バイト文字は、旧版と同じく kuroshiro でローマ字にする (transliterate.ts)。

import * as Blockly from 'blockly/core';
import { pythonGenerator, Order } from 'blockly/python';
import { preprocessName, warmNames } from './transliterate';

type Gen = typeof pythonGenerator;
const forBlock = pythonGenerator.forBlock;

/** ブロックの方向の値 ("top" など、JSON の文字列) → pyCHaser の名前 */
const DIRECTION: Record<string, string> = { '"top"': 'Up', '"bottom"': 'Down', '"left"': 'Left', '"right"': 'Right' };
/** 周囲9マスの位置 (0〜8) → 名前 */
const POSITION = ['UpLeft', 'Up', 'UpRight', 'Left', 'Center', 'Right', 'DownLeft', 'Down', 'DownRight'];
/** マスの中身 (0〜3) → 名前 */
const ITEM = ['Floor', 'Enemy', 'Block', 'Item'];

/** import 文などを、ファイルの先頭にまとめて出すための入れ物 (Blockly では protected だが、ブロックの生成から使う決まり) */
const definitions = (gen: Gen): Record<string, string> => (gen as unknown as { definitions_: Record<string, string> }).definitions_;

const field = (block: Blockly.Block, name: string): string => String(block.getFieldValue(name));
const dir = (code: string): string => DIRECTION[code] ?? code;
const pos = (code: string): string => POSITION[Number(code)] ?? code;
const item = (code: string): string => ITEM[Number(code)] ?? code;
const isIndex = (code: string): boolean => /^\d+$/.test(code);

const USAGE = `"""
【ライブラリの配置方法】
    同じフォルダ内に「lib」フォルダを作成し、その中に「pyCHaser.py」ファイルを配置してください。

【サーバーとの接続方法】
    Client クラスの引数に port, name, host を指定します。
    指定しない場合は、実行時に入力を求められます。
    例： player = Client(2010, "Cool", "localhost")

    プログラムの末尾にある以下の記述により、コマンドライン引数を使って接続情報を指定できます。

        parser.add_argument('-p', '--port', default=2010)
        parser.add_argument('-n', '--name', default='sample')
        parser.add_argument('-i', '--host', default='localhost')

    default の値を変更することで、引数を省略した場合に使用される初期値を変更できます。

    【使用例】

        python sample.py -p 2010 -n Cool -i localhost
        python sample.py --port 2010 --name Cool --host localhost
        python sample.py -n Cool


【行動関数の記述形式】
    行動関数は「行動(方向)」の形式で記述します。
     行動は「walk」「look」「search」「put」の4種類
     方向は「Right」「Up」「Left」「Down」の4種類
    例： walk(Up), search(Right) など

【マスの情報】
    行動関数が返すマップ情報は、以下のいずれかの種類です。
    「Floor」:なにもない
    「Enemy」:相手
    「Block」:ブロック
    「Item」 :アイテム

【マップ情報の構造】
    get_ready() と walk()/put() は、自分を中心とする周囲9マスの情報
    (walk/put は行動後の位置での情報) を以下の順番でリストとして返します。

    「UpLeft」  |  「Up」   |「UpRight」
    -----------+-----------+-----------
    「Left」    |「Center」 |  「Right」
    -----------+-----------+-----------
    「DownLeft」| 「Down」  |「DownRight」

    look() と search() は別の範囲の9マスを返します。詳しくは lib/pyCHaser.py の
    先頭の説明を参照してください。
"""

`;

let registered = false;

export function registerPythonGenerators(): void {
  if (registered) return;
  registered = true;

  // 旧版は wait(n); と出していたが、pyCHaser に wait はない。標準の time.sleep にする
  forBlock['wait'] = (block, gen: Gen) => {
    definitions(gen)['import_time'] = 'import time';
    return `time.sleep(${Number(block.getFieldValue('seconds'))})\n`;
  };

  forBlock['server_join'] = (block, gen: Gen) => {
    const body = gen.statementToCode(block, 'main_loop_content');
    const defs = definitions(gen);
    defs['import_argparse'] = 'import argparse';
    defs['import_chaser'] = 'from lib.pyCHaser import * # lib/pyCHaser.py';
    defs['usage_comment'] = USAGE;
    const I = gen.INDENT;

    const globals: string[] = [];
    for (const v of Blockly.Variables.allUsedVarModels(block.workspace) ?? []) globals.push(gen.getVariableName(v.getId()));
    for (const v of Blockly.Variables.allDeveloperVariables(block.workspace)) globals.push(gen.nameDB_!.getName(v, Blockly.Names.NameType.DEVELOPER_VARIABLE));
    const globalLine = globals.length ? `global ${globals.join(', ')}\n` : '';

    const name = (block.getFieldValue('name') as string) || 'COOL';
    return (
      `def main(port, name, host):\n${I}${globalLine}\n\n${I}# サーバーと接続\n${I}player = Client(port=port, name=name, host=host)\n\n` +
      body +
      '\n\n\nif __name__ == "__main__":\n' +
      `${I}parser = argparse.ArgumentParser()\n` +
      `${I}parser.add_argument('-p', '--port', default=2009)\n` +
      `${I}parser.add_argument('-n', '--name', default='${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}')\n` +
      `${I}parser.add_argument('-i', '--host', default='localhost')\n\n` +
      `${I}args = parser.parse_args()\n\n` +
      `${I}main(port=args.port, name=args.name, host=args.host)\n`
    );
  };

  forBlock['get_ready'] = () => 'map_info = player.get_ready()\n';
  forBlock['move_player'] = (block) => `player.walk(${dir(field(block, 'move'))})\n`;
  forBlock['put_wall'] = (block) => `player.put(${dir(field(block, 'put_wall'))})\n`;
  forBlock['look'] = (block) => `look_info = player.look(${dir(field(block, 'look'))})\n`;
  forBlock['search'] = (block) => `search_info = player.search(${dir(field(block, 'search'))})\n`;

  forBlock['random_move'] = (_block, gen: Gen) => {
    definitions(gen)['import_random'] = 'import random';
    const I = gen.INDENT;
    return [
      '__noblock = []',
      'if (map_info[Up] != Block):',
      `${I}__noblock.append(Up)`,
      'if (map_info[Down] != Block):',
      `${I}__noblock.append(Down)`,
      'if (map_info[Left] != Block):',
      `${I}__noblock.append(Left)`,
      'if (map_info[Right] != Block):',
      `${I}__noblock.append(Right)`,
      'player.walk(random.choice(__noblock))',
      '',
    ].join('\n');
  };

  // マスの読み取り (初級: ドロップダウン)。search は位置を数字のまま使う (旧版と同じ)
  const read = (type: string, variable: string, named: boolean): void => {
    forBlock[type] = (block) => [`${variable}[${named ? pos(field(block, 'map_position')) : field(block, 'map_position')}]`, Order.ATOMIC];
  };
  read('get_value', 'map_info', true);
  read('get_look_value', 'look_info', true);
  read('get_search_value', 'search_info', false);

  const compare = (type: string, variable: string, named: boolean): void => {
    forBlock[type] = (block) => [
      `${variable}[${named ? pos(field(block, 'map_position')) : field(block, 'map_position')}] == ${item(field(block, 'map_item'))}`,
      Order.NONE,
    ];
  };
  compare('if_value', 'map_info', true);
  compare('if_look_value', 'look_info', true);
  compare('if_search_value', 'search_info', false);

  // ---- 発展編 ----
  const value = (block: Blockly.Block, gen: Gen, name: string): string => gen.valueToCode(block, name, Order.ATOMIC);

  forBlock['direction4_value'] = (block) => [DIRECTION[field(block, 'direction_value')] ?? field(block, 'direction_value'), Order.ATOMIC];
  forBlock['position9_value'] = (block) => [pos(field(block, 'position_value')), Order.ATOMIC];
  forBlock['position9_num_value'] = (block) => [field(block, 'position_num_value'), Order.ATOMIC];
  forBlock['item4_value'] = (block) => [item(field(block, 'item_value')), Order.ATOMIC];

  forBlock['move_player_exp'] = (block, gen: Gen) => `player.walk(${dir(value(block, gen, 'move'))})\n`;
  forBlock['put_wall_exp'] = (block, gen: Gen) => `player.put(${dir(value(block, gen, 'put_wall'))})\n`;
  forBlock['look_exp'] = (block, gen: Gen) => `look_info = player.look(${dir(value(block, gen, 'look'))})\n`;
  forBlock['search_exp'] = (block, gen: Gen) => `search_info = player.search(${dir(value(block, gen, 'search'))})\n`;

  forBlock['get_ready_list'] = () => ['map_info', Order.ATOMIC];
  forBlock['look_list'] = () => ['look_info', Order.ATOMIC];
  forBlock['search_list'] = () => ['search_info', Order.ATOMIC];

  const indexExp = (type: string, variable: string, named: boolean): void => {
    forBlock[type] = (block, gen: Gen) => {
      const p = value(block, gen, 'map_position');
      return [`${variable}[${named && isIndex(p) ? pos(p) : p}]`, Order.ATOMIC];
    };
  };
  indexExp('get_value_exp', 'map_info', true);
  indexExp('get_look_value_exp', 'look_info', true);
  indexExp('get_search_value_exp', 'search_info', false);

  const compareExp = (type: string, variable: string, named: boolean): void => {
    forBlock[type] = (block, gen: Gen) => {
      const p = value(block, gen, 'map_position');
      const i = value(block, gen, 'map_item');
      return [`${variable}[${named && isIndex(p) ? pos(p) : p}] == ${isIndex(i) ? item(i) : i}`, Order.NONE];
    };
  };
  compareExp('if_value_exp', 'map_info', true);
  compareExp('if_look_value_exp', 'look_info', true);
  compareExp('if_search_value_exp', 'search_info', false);

  forBlock['infinite_loop'] = (block, gen: Gen) => `while True:\n${gen.addLoopTrap(gen.statementToCode(block, 'infinite_loop_content'), block)}`;
  forBlock['math_number_dropdown'] = (block) => [field(block, 'NUM'), Order.ATOMIC];
  // コメントだけの文は、if の中などに置くと Python では「中身がない」と言われるので、pass を添える
  forBlock['comment_block'] = (block) => `pass  # ${String(block.getFieldValue('COMMENT')).replace(/[\r\n]+/g, ' ')}\n`;
}

/**
 * ワークスペースを Python のプログラムにする。ブロックが何もなければ空。
 * 変数名・関数名は、日本語などの 2 バイト文字をローマ字にしてから Blockly の名前の安全化 (safeName) に渡す (旧版と同じ)。
 * 標準のままだと "_EF_BC_92_E5_80_8D" のように 16 進になる。
 * ローマ字の用意 (辞書の読み込み) を待つので非同期。JavaScript 側の名前には掛けないよう、生成している間だけ差し替える。
 */
export async function workspaceToPython(workspace: Blockly.Workspace): Promise<string> {
  await warmNames(workspace);
  const proto = Blockly.Names.prototype as unknown as { safeName: (this: unknown, name: string) => string };
  const original = proto.safeName;
  proto.safeName = function (this: unknown, name: string): string {
    return original.call(this, preprocessName(name));
  };
  try {
    pythonGenerator.STATEMENT_PREFIX = null as unknown as string;
    return pythonGenerator.workspaceToCode(workspace);
  } finally {
    proto.safeName = original;
  }
}
