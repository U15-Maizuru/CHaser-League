// 画面に出さない Blockly のワークスペースで、プログラムファイルからコードを作る。
// 主催者の画面で、参加者のプログラムを読み込んで動かすときに使う (編集画面は要らない)。

import * as Blockly from 'blockly/core';
import { javascriptGenerator } from 'blockly/javascript';
import { workspaceToPython } from './generators-py';
import { importProgramFile } from './files';
import { initBlockly, type Lang } from './setup';

/** プログラムファイル (.blch / .json / .xml) を読み込み、実行用の JavaScript にする。ブロックの強調は付けない */
export async function programFileToCode(file: File, lang: Lang): Promise<string> {
  initBlockly(lang);
  const ws = new Blockly.Workspace();
  try {
    await importProgramFile(file, ws);
    javascriptGenerator.STATEMENT_PREFIX = null;
    return javascriptGenerator.workspaceToCode(ws);
  } finally {
    ws.dispose();
  }
}

/** プログラムファイル (.blch / .json / .xml) を、Python のプログラムにする */
export async function programFileToPython(file: File, lang: Lang): Promise<string> {
  initBlockly(lang);
  const ws = new Blockly.Workspace();
  try {
    await importProgramFile(file, ws);
    return await workspaceToPython(ws);
  } finally {
    ws.dispose();
  }
}
