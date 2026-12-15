// 代理エントリーで預かったファイルを、リーグが動かせるプログラムにする。リーグの画面 (apps/league-web/src/convert.ts) と同じ変換。
//
//   .blch / .json / .xml  Blockly CHaser の「作る」で保存したブロックのファイル → JavaScript
//                         (Blockly CHaser の主催者の画面と同じ変換 programFileToCode。ブロックの強調は付かない)
//   .py                   Python のプログラム (そのまま)
//   .js                   Blockly CHaser の「コード表示 → JavaScript」をそのまま保存したもの
//
// 変換の部品 (Blockly、約 1MB) は、ブロックのファイルを選んだときにだけ読み込む。

/** 選べるファイル */
export const ACCEPT = '.blch,.json,.xml,.js,.py,.txt';

export const BLOCK_EXTENSIONS = ['.blch', '.json', '.xml'] as const;

export const isBlockFile = (name: string): boolean => BLOCK_EXTENSIONS.some((e) => name.toLowerCase().endsWith(e));

export class ConvertError extends Error {}

export interface Program {
  /** 言語。拡張子から決まらないとき (.txt) は null (呼び出し側が、中身から見当をつける) */
  language: 'python' | 'javascript' | null;
  source: string;
  /** ブロックのファイルから変換したか */
  converted: boolean;
}

/** 画面の言語 (ブロックの名前の訳)。ブロックのファイルの中身には影響しない */
const BLOCK_LANG = 'ja' as const;

export async function fileToProgram(file: File): Promise<Program> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.py')) return { language: 'python', source: await file.text(), converted: false };
  if (name.endsWith('.js')) return { language: 'javascript', source: await file.text(), converted: false };
  if (isBlockFile(name)) {
    const { programFileToCode } = await import('@blockly-chaser-web/blockly/headless');
    let source: string;
    try {
      source = await programFileToCode(file, BLOCK_LANG);
    } catch (e) {
      throw new ConvertError(`ブロックのファイルを読めませんでした: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!source.trim()) throw new ConvertError('ブロックがありません。プログラムを作ってから保存したファイルを選んでください');
    return { language: 'javascript', source, converted: true };
  }
  if (name.endsWith('.txt')) return { language: null, source: await file.text(), converted: false };
  throw new ConvertError('このファイルは使えません (.blch .json .xml .py .js)');
}
