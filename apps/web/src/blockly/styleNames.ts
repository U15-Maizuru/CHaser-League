// 自作のブロックの色の名前 (blocks.ts の setStyle で使う)。実際の色は、テーマが持つ (setup.ts)。
// 画面のない変換 (headless.ts・リーグの変換) からも読むので、ここは Blockly に依存させない。

export const STYLE = {
  game: 'chaser_game',
  action: 'chaser_action',
  value: 'chaser_value',
  cond: 'chaser_cond',
  pos: 'chaser_pos',
  list: 'chaser_list',
  loop: 'chaser_loop',
  number: 'chaser_number',
  comment: 'chaser_comment',
} as const;
