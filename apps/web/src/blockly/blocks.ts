// CHaser 用のカスタムブロック (旧版 public/javascripts/blocks/chaser_block.js の移植)。
// ブロックの type 名とフィールド名は、保存済みプログラムを読み込めるように旧版と完全に同じにしている。
// 表示文言は Blockly.Msg から引くので、言語を切り替えたら registerChaserBlocks() をもう一度呼ぶ。

import * as Blockly from 'blockly/core';
import { t } from '../i18n';
import { loops as loopBlocks } from 'blockly/blocks';

type Opt = [string, string];

const msg = (key: string): string => Blockly.Msg[key] ?? key;

const dirOptions = (): Opt[] => [
  [msg('DIRECTION_COMMAND_TOP'), '"top"'],
  [msg('DIRECTION_COMMAND_BOTTOM'), '"bottom"'],
  [msg('DIRECTION_COMMAND_LEFT'), '"left"'],
  [msg('DIRECTION_COMMAND_RIGHT'), '"right"'],
];

/** 9マスの位置。値は get_ready の文字列の添字 (0 1 2 / 3 4 5 / 6 7 8) */
const posOptions = (): Opt[] => [
  [msg('POSISION_COMMAND_TOP'), '1'],
  [msg('POSISION_COMMAND_BOTTOM'), '7'],
  [msg('POSISION_COMMAND_LEFT'), '3'],
  [msg('POSISION_COMMAND_RIGHT'), '5'],
  [msg('POSISION_COMMAND_TOPLEFT'), '0'],
  [msg('POSISION_COMMAND_TOPRIGHT'), '2'],
  [msg('POSISION_COMMAND_BOTTOMLEFT'), '6'],
  [msg('POSISION_COMMAND_BOTTOMRIGHT'), '8'],
  [msg('POSISION_COMMAND_CENTER'), '4'],
];

/** search の結果は9マスの直線。表示は 1〜9 番目、値は添字 0〜8 */
const numOptions = (): Opt[] => Array.from({ length: 9 }, (_, i): Opt => [String(i + 1), String(i)]);

const itemOptions = (): Opt[] => [
  [t('アイテム'), '3'],
  [t('ブロック'), '2'],
  [t('プレイヤー'), '1'],
  [t('なにもない'), '0'],
];

/** サーバーに参加するブロックの「マップ」の選択肢。ルーム一覧を取得したら setRoomOptions で差し替える */
let roomOptions: Opt[] = [];
export const setRoomOptions = (opts: Opt[]): void => {
  roomOptions = opts;
};

const COLOUR_GAME = 195;
const COLOUR_ACTION = 90;
const COLOUR_VALUE = 260;
const COLOUR_COND = 225;
const COLOUR_POS = 150;
const COLOUR_LIST = 290;

type BlockThis = Blockly.Block & Record<string, any>;
type Def = { init: (this: BlockThis) => void; getDeveloperVariables?: () => string[] };

const define = (type: string, def: Def): void => {
  (Blockly.Blocks as Record<string, Def>)[type] = def;
};

/** 方向を選んで実行する文ブロック */
function actionBlock(type: string, field: string, suffixMsg: string, devVars?: string[]): void {
  define(type, {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(dirOptions()), field).appendField(t('方向') + msg(suffixMsg));
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLOUR_ACTION);
    },
    ...(devVars ? { getDeveloperVariables: () => devVars } : {}),
  });
}

/** 周辺情報の値を取り出す値ブロック (基本編: 位置をプルダウンで選ぶ) */
function readBlock(type: string, labelMsg: string, positions: () => Opt[], suffix: string, output: string, colour: number, tail = ''): void {
  define(type, {
    init() {
      this.appendDummyInput()
        .appendField(msg(labelMsg))
        .appendField(new Blockly.FieldDropdown(positions()), 'map_position')
        .appendField(suffix + msg('MAP_VALUE_INFO') + tail);
      this.setInputsInline(true);
      this.setOutput(true, output);
      this.setColour(colour);
    },
  });
}

/** 周辺情報が○○なら、の条件ブロック (基本編) */
function condBlock(type: string, labelMsg: string, positions: () => Opt[], suffix: string): void {
  define(type, {
    init() {
      this.appendDummyInput()
        .appendField(msg(labelMsg))
        .appendField(new Blockly.FieldDropdown(positions()), 'map_position')
        .appendField(suffix + msg('MAP_VALUE_INFO') + t('が'))
        .appendField(new Blockly.FieldDropdown(itemOptions()), 'map_item')
        .appendField(t('なら'));
      this.setInputsInline(true);
      this.setOutput(true, 'Boolean');
      this.setColour(COLOUR_COND);
    },
  });
}

/** 方向を値ブロックで受け取る文ブロック (発展編) */
function actionBlockExp(type: string, input: string, suffixMsg: string, devVars?: string[]): void {
  define(type, {
    init() {
      this.appendValueInput(input).setCheck('Direction4');
      this.appendDummyInput().appendField(msg(suffixMsg));
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLOUR_ACTION);
    },
    ...(devVars ? { getDeveloperVariables: () => devVars } : {}),
  });
}

/** 周辺情報の値を取り出す値ブロック (発展編: 位置を値ブロックで受け取る) */
function readBlockExp(type: string, labelMsg: string, posCheck: string): void {
  define(type, {
    init() {
      this.appendDummyInput().appendField(msg(labelMsg));
      this.appendValueInput('map_position').setCheck(posCheck);
      this.appendDummyInput().appendField(msg('MAP_VALUE_INFO'));
      this.setInputsInline(true);
      this.setOutput(true, 'Item4');
      this.setColour(COLOUR_VALUE);
    },
  });
}

function condBlockExp(type: string, labelMsg: string, posCheck: string): void {
  define(type, {
    init() {
      this.appendDummyInput().appendField(msg(labelMsg));
      this.appendValueInput('map_position').setCheck(posCheck);
      this.appendDummyInput().appendField(msg('MAP_VALUE_INFO') + t('が'));
      this.appendValueInput('map_item').setCheck('Item4');
      this.appendDummyInput().appendField(t('なら'));
      this.setInputsInline(true);
      this.setOutput(true, 'Boolean');
      this.setColour(COLOUR_COND);
    },
  });
}

function listBlock(type: string, label: string): void {
  define(type, {
    init() {
      this.appendDummyInput().appendField(label);
      this.setInputsInline(true);
      this.setOutput(true, 'Array');
      this.setColour(COLOUR_LIST);
    },
  });
}

export function registerChaserBlocks(): void {
  define('wait', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldNumber(0, 0, 60, 0.1), 'seconds').appendField(t('秒　待つ'));
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLOUR_GAME);
    },
  });

  define('server_join', {
    init() {
      const modeOptions: Opt[] = [
        [t('CPU対戦'), 'auto'],
        [t('ユーザー対戦'), 'vs'],
      ];
      this.appendDummyInput()
        .appendField(t('合言葉'))
        // 合言葉は ASCII のみ (ルームの内部キーに使うため)
        .appendField(new Blockly.FieldTextInput('', (v: string) => (/^[\x00-\x7F]*$/.test(v) ? v : '')), 'room_token')
        .appendField(t('で'))
        // 保存済みのプログラムが指す部屋が今の一覧になくても、選択を失わないよう現在値を選択肢に含める
        .appendField(
          new Blockly.FieldDropdown(function (this: Blockly.FieldDropdown): Opt[] {
            const current = this.getValue();
            const list = roomOptions.length ? roomOptions : [[t('(読み込み中)'), '']] as Opt[];
            return current && !list.some(([, v]) => v === current) ? [...list, [current, current]] : list;
          }),
          'map_id',
        )
        .appendField(t('の'))
        .appendField(new Blockly.FieldDropdown(modeOptions), 'mode')
        .appendField(msg('SERVER_JOIN_BEFORE'))
        .appendField(new Blockly.FieldTextInput(''), 'name')
        .appendField(msg('SERVER_JOIN_AFTER'));
      this.appendStatementInput('main_loop_content').setCheck(null);
      this.setInputsInline(true);
      this.setColour(COLOUR_GAME);
    },
    getDeveloperVariables: () => ['player'],
  });

  define('get_ready', {
    init() {
      this.appendDummyInput().appendField(msg('WAIT_MY_TURN'));
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLOUR_GAME);
    },
    getDeveloperVariables: () => ['map_info'],
  });

  // ---- 基本編 ----
  actionBlock('move_player', 'move', 'MOVE_MSG');
  actionBlock('put_wall', 'put_wall', 'PUT_MSG');
  actionBlock('look', 'look', 'LOOK_MSG', ['look_info']);
  actionBlock('search', 'search', 'SEARCH_MSG', ['search_info']);

  define('random_move', {
    init() {
      this.appendDummyInput().appendField(t('ランダムに移動する'));
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLOUR_ACTION);
      this.setTooltip(t('ブロックを避けてランダムに移動する'));
    },
  });

  readBlock('get_value', 'MYSELF', posOptions, t('の'), 'Number', COLOUR_VALUE);
  readBlock('get_look_value', 'LOOK_VAL', posOptions, t('の'), 'Number', COLOUR_VALUE);
  readBlock('get_search_value', 'SEARCH_VAL', numOptions, t('番目の'), 'Number', COLOUR_VALUE);
  // 旧版は get_value 系の見出しが「自分の」+ 位置 + 「の」+ マス、search だけ「N番目の」+ マス。上の呼び出しで再現している
  condBlock('if_value', 'MYSELF', posOptions, t('の'));
  condBlock('if_look_value', 'LOOK_VAL', posOptions, t('の'));
  condBlock('if_search_value', 'SEARCH_VAL', numOptions, t('番目の'));

  define('infinite_loop', {
    init() {
      this.appendDummyInput().appendField(msg('INFINITE_LOOP'));
      this.appendStatementInput('infinite_loop_content').setCheck(null);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(120);
    },
  });
  // 無限ループもループとして扱う (ループ内でのみ使える break / continue を置けるようにする)
  loopBlocks?.loopTypes?.add('infinite_loop');

  define('math_number_dropdown', {
    init() {
      const options: Opt[] = Array.from({ length: 11 }, (_, i): Opt => [String(i), String(i)]);
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(options), 'NUM');
      this.setOutput(true, 'Number');
      this.setColour(230);
    },
  });

  // ---- 発展編 ----
  define('direction4_value', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(dirOptions()), 'direction_value').appendField(t('方向'));
      this.setInputsInline(true);
      this.setOutput(true, 'Direction4');
      this.setColour(COLOUR_ACTION);
    },
  });
  define('position9_value', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(posOptions()), 'position_value').appendField(t('の'));
      this.setInputsInline(true);
      this.setOutput(true, 'Position9');
      this.setColour(COLOUR_POS);
    },
  });
  define('position9_num_value', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(numOptions()), 'position_num_value').appendField(t('番目の'));
      this.setInputsInline(true);
      this.setOutput(true, 'Position9_num');
      this.setColour(COLOUR_POS);
    },
  });
  define('item4_value', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldDropdown(itemOptions()), 'item_value');
      this.setInputsInline(true);
      this.setOutput(true, 'Item4');
      this.setColour(COLOUR_COND);
    },
  });

  actionBlockExp('move_player_exp', 'move', 'MOVE_MSG');
  actionBlockExp('put_wall_exp', 'put_wall', 'PUT_MSG');
  actionBlockExp('look_exp', 'look', 'LOOK_MSG', ['look_info']);
  actionBlockExp('search_exp', 'search', 'SEARCH_MSG', ['search_info']);

  listBlock('get_ready_list', t('周辺情報リスト'));
  listBlock('look_list', t('近隣情報リスト'));
  listBlock('search_list', t('遠方情報リスト'));

  readBlockExp('get_value_exp', 'MYSELF', 'Position9');
  readBlockExp('get_look_value_exp', 'LOOK_VAL', 'Position9');
  readBlockExp('get_search_value_exp', 'SEARCH_VAL', 'Position9_num');
  condBlockExp('if_value_exp', 'MYSELF', 'Position9');
  condBlockExp('if_look_value_exp', 'LOOK_VAL', 'Position9');
  condBlockExp('if_search_value_exp', 'SEARCH_VAL', 'Position9_num');

  define('comment_block', {
    init() {
      this.appendDummyInput().appendField(new Blockly.FieldTextInput('コメント'), 'COMMENT');
      this.setColour('#FFF9C4');
      this.setPreviousStatement(true);
      this.setNextStatement(true);
      this.setTooltip(t('コードには影響しないコメントブロック'));
    },
  });
}
