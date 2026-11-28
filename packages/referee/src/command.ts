// Bot から届くコマンド文字列の解析。Bot は信頼できないので、決まった形以外はすべて null にする。
//
// 形式: 'gr' (GetReady)、または 行動の文字 + 方向の文字
//   行動: w=Walk l=Look s=Search p=Put
//   方向: u=上 d=下 l=左 r=右

import type { Direction } from '@blockly-chaser/engine';

export type ActionKind = 'walk' | 'look' | 'search' | 'put';

export type Command = { kind: 'ready' } | { kind: ActionKind; dir: Direction };

/** これより長い入力は、中身を見ずに不正とする */
export const MAX_COMMAND_LENGTH = 8;

function actionOf(ch: string): ActionKind | null {
  switch (ch) {
    case 'w':
      return 'walk';
    case 'l':
      return 'look';
    case 's':
      return 'search';
    case 'p':
      return 'put';
    default:
      return null;
  }
}

function directionOf(ch: string): Direction | null {
  switch (ch) {
    case 'u':
      return 'top';
    case 'd':
      return 'bottom';
    case 'l':
      return 'left';
    case 'r':
      return 'right';
    default:
      return null;
  }
}

/** 不正なら null。余分な空白や改行は許さない (改行などの除去は通信側の役目) */
export function parseCommand(raw: unknown): Command | null {
  if (typeof raw !== 'string' || raw.length > MAX_COMMAND_LENGTH) return null;
  if (raw === 'gr') return { kind: 'ready' };
  if (raw.length !== 2) return null;
  const kind = actionOf(raw.charAt(0));
  const dir = directionOf(raw.charAt(1));
  if (kind === null || dir === null) return null;
  return { kind, dir };
}
