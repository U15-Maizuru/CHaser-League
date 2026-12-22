// Blockly の初期化 (言語・ブロック・コード生成器の登録)、ワークスペースの作成、コード生成。

import * as Blockly from 'blockly/core';
import 'blockly/blocks';
import { javascriptGenerator } from 'blockly/javascript';
import * as BlocklyJa from 'blockly/msg/ja';
import { registerChaserBlocks, setRoomOptions } from './blocks';
import { fitFlyoutToWidth, LOOK_STYLES, lookInjectOptions, startScaleFor, type BlockLook } from './looks';
import { registerJavascriptGenerators } from './generators-js';
import { registerPythonGenerators } from './generators-py';
import { MSG_JA, MSG_JA_K } from '../i18n/blockly';
import basicToolbox from './toolbox/basic.xml?raw';
import expertToolbox from './toolbox/expert.xml?raw';

export type Lang = 'ja' | 'ja-k';
export type Mode = 'basic' | 'expert';
export type { BlockLook } from './looks';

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

// 作業面・分類の一覧・ブロックの一覧の色は、画面の明るさ (styles/tokens.css) に合わせる。点の背景の色は Create.css。
// ブロックの色は、ブロックの見た目 (looks.ts) で決まる (ライトでもダークでも同じ色。ブロックの区切りが見やすい)
const LIGHT_COMPONENTS: Blockly.Theme.ComponentStyle = {
  workspaceBackgroundColour: '#ffffff',
  toolboxBackgroundColour: '#eef0f8',
  toolboxForegroundColour: '#17182e',
  flyoutBackgroundColour: '#dfe2ef',
  flyoutForegroundColour: '#17182e',
  flyoutOpacity: 1,
  scrollbarColour: '#9aa0c4',
};

const DARK_COMPONENTS: Blockly.Theme.ComponentStyle = {
  workspaceBackgroundColour: '#0d0f22',
  toolboxBackgroundColour: '#151834',
  toolboxForegroundColour: '#f2f4ff',
  flyoutBackgroundColour: '#1b1e3d',
  flyoutForegroundColour: '#f2f4ff',
  flyoutOpacity: 1,
  scrollbarColour: '#3a3f7a',
  insertionMarkerColour: '#ffffff',
  cursorColour: '#ffd23f',
};

/** 見た目 × 画面の明るさの 4 つのテーマ。名前は、クラシックはこれまでと同じ (chaser / chaser-dark) */
const theme = (name: string, look: BlockLook, componentStyles: Blockly.Theme.ComponentStyle) =>
  Blockly.Theme.defineTheme(name, { name, base: Blockly.Themes.Classic, componentStyles, ...LOOK_STYLES[look] });
const THEMES: Record<BlockLook, { light: Blockly.Theme; dark: Blockly.Theme }> = {
  classic: { light: theme('chaser', 'classic', LIGHT_COMPONENTS), dark: theme('chaser-dark', 'classic', DARK_COMPONENTS) },
  scratch: { light: theme('chaser-scratch', 'scratch', LIGHT_COMPONENTS), dark: theme('chaser-scratch-dark', 'scratch', DARK_COMPONENTS) },
};

/** いまの画面がダークか (tokens.css の color-scheme で決まる。端末の設定と「画面の明るさ」の両方が効く) */
function isDark(): boolean {
  return getComputedStyle(document.documentElement).colorScheme.includes('dark');
}

const currentTheme = (look: BlockLook) => THEMES[look][isDark() ? 'dark' : 'light'];

/** 画面の明るさが変わったら (設定の切り替え・端末のダークモード)、ワークスペースの色も変える。戻り値で見張りをやめる */
export function followColorScheme(ws: Blockly.WorkspaceSvg, look: BlockLook): () => void {
  const update = () => {
    const next = currentTheme(look);
    if (ws.getTheme() !== next) ws.setTheme(next);
  };
  const media = matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', update);
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    media.removeEventListener('change', update);
    observer.disconnect();
  };
}

/** toolboxXml を渡すと、モードの既定のツールボックスの代わりに使う (チュートリアルのステージ用) */
export function createWorkspace(container: HTMLElement, mode: Mode, look: BlockLook, toolboxXml?: string): Blockly.WorkspaceSvg {
  // Scratch風の CSS (looks.css) は、この印のある入れ物の中だけに効く
  container.classList.toggle('bc-look-scratch', look === 'scratch');
  const ws = Blockly.inject(container, {
    ...lookInjectOptions(look, toolboxXml ?? (mode === 'expert' ? expertToolbox : basicToolbox)),
    theme: currentTheme(look),
    // ゴミ箱・拡大縮小のアイコン (sprites.svg) の置き場。既定は外部サイト (blockly.com) なので、同梱の複製を使う
    media: import.meta.env.BASE_URL + 'blockly-media/',
    grid: { spacing: 25, length: 3, colour: '#c5c9e3', snap: true },
    trashcan: true,
    // タブレットで触りやすいよう、ズーム操作を画面に出す。ホイールはスクロールに使う。
    // 最初の大きさは、見た目と作業面の幅で決める (Scratch風はブロックが大きいので、狭い画面では小さくする)
    zoom: { controls: true, wheel: false, startScale: startScaleFor(look, container.clientWidth), maxScale: 2, minScale: 0.5 },
    move: { scrollbars: true, drag: true, wheel: true },
    sounds: false,
  });
  fitFlyoutToWidth(ws);
  return ws;
}

/** 作業面の入れ物の大きさが変わったときに呼ぶ (Blockly の大きさの合わせ直しと、ブロックの一覧の開け閉めの切り替え) */
export function resizeWorkspace(ws: Blockly.WorkspaceSvg): void {
  Blockly.svgResize(ws);
  fitFlyoutToWidth(ws);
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
