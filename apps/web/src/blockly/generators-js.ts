// ブロック → JavaScript (旧版 public/javascripts/generators/javascript_chaser.js の移植)。
// 生成したコードは @blockly-chaser/runtime の ProgramRunner (JS-Interpreter) で実行する。
// map_info / look_info / search_info は、get_ready() などが返す9桁の数字列を入れる変数。

import * as Blockly from 'blockly/core';
import { javascriptGenerator, Order } from 'blockly/javascript';

type Gen = typeof javascriptGenerator;
const forBlock = javascriptGenerator.forBlock;

const randomString = (length: number): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < length; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
};

const field = (block: Blockly.Block, name: string): string => String(block.getFieldValue(name));

/** 値を返すだけのブロック (ドロップダウンの値をそのままコードにする) */
const constant = (type: string, fieldName: string): void => {
  forBlock[type] = (block) => [field(block, fieldName), Order.ATOMIC];
};

/** 変数 + 添字 (map_info[4] など) */
const indexed = (type: string, variable: string): void => {
  forBlock[type] = (block) => [`${variable}[${field(block, 'map_position')}]`, Order.ATOMIC];
};
const indexedExp = (type: string, variable: string): void => {
  forBlock[type] = (block, gen: Gen) => [`${variable}[${gen.valueToCode(block, 'map_position', Order.ATOMIC)}]`, Order.ATOMIC];
};

/** 変数[添字] == アイテム、の条件 */
const compare = (type: string, variable: string): void => {
  forBlock[type] = (block) => [`${variable}[${field(block, 'map_position')}] == ${field(block, 'map_item')}`, Order.NONE];
};
const compareExp = (type: string, variable: string): void => {
  forBlock[type] = (block, gen: Gen) => [
    `${variable}[${gen.valueToCode(block, 'map_position', Order.ATOMIC)}] == ${gen.valueToCode(block, 'map_item', Order.ATOMIC)}`,
    Order.NONE,
  ];
};

export function registerJavascriptGenerators(): void {
  javascriptGenerator.addReservedWords('exit,highlightBlock,map_info,look_info,search_info,player');

  forBlock['wait'] = (block) => `wait(${Number(block.getFieldValue('seconds'))});\n`;

  forBlock['server_join'] = (block, gen: Gen) => {
    const mapId = field(block, 'map_id');
    const mode = field(block, 'mode');
    const token = (block.getFieldValue('room_token') as string) || randomString(8);
    const name = (block.getFieldValue('name') as string) || 'NoName';
    const body = gen.statementToCode(block, 'main_loop_content');
    // 「ユーザー対戦」を選んだら、CPU 付きルーム(auto_)の vs_ 版に入る
    const roomId = mode === 'vs' ? mapId.replace(/^auto_/, 'vs_') : mapId;
    return `join(${JSON.stringify(`${roomId}?${token}`)}, ${JSON.stringify(name)});\n${body}`;
  };

  forBlock['get_ready'] = () => 'map_info = get_ready();\n';

  constant('direction4_value', 'direction_value');
  constant('position9_value', 'position_value');
  constant('position9_num_value', 'position_num_value');
  constant('item4_value', 'item_value');

  forBlock['move_player'] = (block) => `map_info = move_player(${field(block, 'move')});\n`;
  forBlock['put_wall'] = (block) => `map_info = put_wall(${field(block, 'put_wall')});\n`;
  forBlock['look'] = (block) => `look_info = look(${field(block, 'look')});\n`;
  forBlock['search'] = (block) => `search_info = search(${field(block, 'search')});\n`;

  forBlock['random_move'] = () => {
    const I = javascriptGenerator.INDENT;
    return [
      '__noblock = [];',
      'if (map_info[1] != 2) {',
      `${I}__noblock.push("top");`,
      '}',
      'if (map_info[7] != 2) {',
      `${I}__noblock.push("bottom");`,
      '}',
      'if (map_info[3] != 2) {',
      `${I}__noblock.push("left");`,
      '}',
      'if (map_info[5] != 2) {',
      `${I}__noblock.push("right");`,
      '}',
      'map_info = move_player(__noblock[Math.floor(Math.random() * __noblock.length)]);',
      '',
    ].join('\n');
  };

  indexed('get_value', 'map_info');
  indexed('get_look_value', 'look_info');
  indexed('get_search_value', 'search_info');
  compare('if_value', 'map_info');
  compare('if_look_value', 'look_info');
  compare('if_search_value', 'search_info');

  // ---- 発展編 ----
  forBlock['move_player_exp'] = (block, gen: Gen) => `map_info = move_player(${gen.valueToCode(block, 'move', Order.ATOMIC)});\n`;
  forBlock['put_wall_exp'] = (block, gen: Gen) => `map_info = put_wall(${gen.valueToCode(block, 'put_wall', Order.ATOMIC)});\n`;
  forBlock['look_exp'] = (block, gen: Gen) => `look_info = look(${gen.valueToCode(block, 'look', Order.ATOMIC)});\n`;
  forBlock['search_exp'] = (block, gen: Gen) => `search_info = search(${gen.valueToCode(block, 'search', Order.ATOMIC)});\n`;

  forBlock['get_ready_list'] = () => ['map_info', Order.ATOMIC];
  forBlock['look_list'] = () => ['look_info', Order.ATOMIC];
  forBlock['search_list'] = () => ['search_info', Order.ATOMIC];

  indexedExp('get_value_exp', 'map_info');
  indexedExp('get_look_value_exp', 'look_info');
  indexedExp('get_search_value_exp', 'search_info');
  compareExp('if_value_exp', 'map_info');
  compareExp('if_look_value_exp', 'look_info');
  compareExp('if_search_value_exp', 'search_info');

  forBlock['infinite_loop'] = (block, gen: Gen) => {
    const body = gen.addLoopTrap(gen.statementToCode(block, 'infinite_loop_content'), block);
    return `while (!false) {\n${body}}\n`;
  };

  forBlock['math_number_dropdown'] = (block) => [field(block, 'NUM'), Order.ATOMIC];
  forBlock['comment_block'] = (block) => `// ${String(block.getFieldValue('COMMENT')).replace(/[\r\n]+/g, ' ')}\n`;
}
