// Blockly の初期化 (言語・ブロック・コード生成器の登録)、ワークスペースの作成、コード生成。

import * as Blockly from 'blockly/core';
import 'blockly/blocks';
import { javascriptGenerator } from 'blockly/javascript';
import * as BlocklyJa from 'blockly/msg/ja';
import { registerChaserBlocks, setRoomOptions } from './blocks';
import { registerJavascriptGenerators } from './generators-js';
import { registerPythonGenerators } from './generators-py';
import { MSG_JA, MSG_JA_K } from '../i18n/blockly';
import basicToolbox from './toolbox/basic.xml?raw';
import expertToolbox from './toolbox/expert.xml?raw';

export type Lang = 'ja' | 'ja-k';
export type Mode = 'basic' | 'expert';

let initializedLang: Lang | null = null;

/** 言語を設定し、ブロックとコード生成器を登録する。言語が変わったときだけやり直す */
export function initBlockly(lang: Lang): void {
  if (initializedLang === lang) return;
  Blockly.setLocale(BlocklyJa as unknown as Record<string, string>);
  Object.assign(Blockly.Msg, lang === 'ja-k' ? MSG_JA_K : MSG_JA);
  registerChaserBlocks();
  registerJavascriptGenerators();
  registerPythonGenerators();
  initializedLang = lang;
}

/** サーバーに参加するブロックの選択肢を、ルーム一覧から作る (CPU 付きルームと、CPU 版のない vs ルーム) */
export function setRoomsForJoinBlock(rooms: { id: string; name: string; cpu: unknown }[]): void {
  const ids = new Set(rooms.map((r) => r.id));
  const opts: [string, string][] = [];
  for (const r of rooms) {
    if (r.name.includes('room_onetime') || r.id.includes('?') || r.id.startsWith('upload_')) continue;
    if (r.cpu) opts.push([r.name, r.id]);
    else if (r.id.startsWith('vs_') && !ids.has(r.id.replace(/^vs_/, 'auto_'))) opts.push([r.name, r.id]);
  }
  setRoomOptions(opts);
}

const theme = Blockly.Theme.defineTheme('chaser', {
  name: 'chaser',
  base: Blockly.Themes.Classic,
  componentStyles: {},
});

/** toolboxXml を渡すと、モードの既定のツールボックスの代わりに使う (チュートリアルのステージ用) */
export function createWorkspace(container: HTMLElement, mode: Mode, toolboxXml?: string): Blockly.WorkspaceSvg {
  return Blockly.inject(container, {
    toolbox: Blockly.utils.xml.textToDom(toolboxXml ?? (mode === 'expert' ? expertToolbox : basicToolbox)),
    theme,
    // ゴミ箱・拡大縮小のアイコン (sprites.png) の置き場。既定は外部サイト (blockly-demo.appspot.com) なので、同梱の複製を使う
    media: import.meta.env.BASE_URL + 'blockly-media/',
    grid: { spacing: 25, length: 3, colour: '#ccc', snap: true },
    trashcan: true,
    // タブレットで触りやすいよう、ズーム操作を画面に出す。ホイールはスクロールに使う
    zoom: { controls: true, wheel: false, startScale: 1.0, maxScale: 2, minScale: 0.5 },
    move: { scrollbars: true, drag: true, wheel: true },
    sounds: false,
  });
}

/** 実行用のコードを作る。ブロックごとに highlightBlock(id) を差し込み、実行中のブロックを光らせられるようにする */
export function generateRunnableCode(ws: Blockly.Workspace): string {
  javascriptGenerator.STATEMENT_PREFIX = 'highlightBlock(%1);\n';
  try {
    return javascriptGenerator.workspaceToCode(ws);
  } finally {
    javascriptGenerator.STATEMENT_PREFIX = null;
  }
}

/** 表示用のコード (強調の呼び出しを含まない) */
export function generateDisplayCode(ws: Blockly.Workspace): string {
  javascriptGenerator.STATEMENT_PREFIX = null;
  return javascriptGenerator.workspaceToCode(ws);
}
