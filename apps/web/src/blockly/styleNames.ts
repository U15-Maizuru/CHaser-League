// 自作のブロックの色の名前 (blocks.ts の setStyle で使う)。実際の色は、ブロックの見た目ごとのテーマが持つ (looks.ts)。
// 画面のない変換 (headless.ts・リーグの変換) からも読むので、ここは Blockly にもプラグインにも依存させない。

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
  /** 「もし」のブロック (controls_if と、その歯車の中のブロック)。Scratch風では制御の色、クラシックでは論理の色 */
  if: 'chaser_if',
} as const;
