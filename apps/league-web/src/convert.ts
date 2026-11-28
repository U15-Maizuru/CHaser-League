// 提出するファイルを、リーグが動かせるプログラムにする。
//
//   .blch / .json / .xml  Blockly CHaser の「作る」で保存したブロックのファイル → JavaScript
//                         (Blockly CHaser の主催者の画面と同じ変換 programFileToCode を使う。ブロックの強調は付かない)
//   .py                   Python のプログラム (そのまま)
//   .js                   Blockly CHaser の「コード表示 → JavaScript」をそのまま保存したもの

import { programFileToCode } from '@blockly-chaser-web/blockly/headless';
import type { Lang } from '@blockly-chaser-web/i18n';
import type { Language } from './api';

/** 選べるファイル。MyPage.tsx の ACCEPT と同じにする */
export const ACCEPT = '.blch,.json,.xml,.js,.py';

export class ConvertError extends Error {}

export async function fileToProgram(file: File, lang: Lang): Promise<{ language: Language; source: string }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.py')) return { language: 'python', source: await file.text() };
  if (name.endsWith('.js')) return { language: 'javascript', source: await file.text() };
  if (name.endsWith('.blch') || name.endsWith('.json') || name.endsWith('.xml')) {
    const source = await programFileToCode(file, lang);
    if (!source.trim()) throw new ConvertError('ブロックがありません。プログラムを作ってから保存したファイルを選んでください');
    return { language: 'javascript', source };
  }
  throw new ConvertError('このファイルは使えません (.blch .json .xml .py .js)');
}
