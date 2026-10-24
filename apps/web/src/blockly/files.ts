// プログラムの保存・読込。形式は旧版と同じ:
//   .blch  ZIP (program.json = Blockly のJSON状態, info.json = 保存日時とバージョン)
//   .json  Blockly のJSON状態をそのまま
//   .xml   旧い Blockly の XML

import * as Blockly from 'blockly/core';
import { unzipSync, zipSync } from 'fflate';
import { t } from '../i18n';

export const APP_VERSION = '3.0.0-alpha.0';

const pad = (n: number): string => String(n).padStart(2, '0');

function timestamp(d = new Date()): string {
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** ワークスペースを .blch (ZIP) のバイト列にする */
export function exportBlch(ws: Blockly.Workspace): Uint8Array {
  const state = Blockly.serialization.workspaces.save(ws);
  const enc = new TextEncoder();
  return zipSync({
    'program.json': enc.encode(JSON.stringify(state, null, 2)),
    'info.json': enc.encode(JSON.stringify({ savedAt: timestamp(), version: APP_VERSION }, null, 2)),
  });
}

export class LoadError extends Error {}

/** ファイルの中身をワークスペースに読み込む。形式は拡張子で見分ける */
export async function importProgramFile(file: File, ws: Blockly.Workspace): Promise<void> {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.xml')) {
      loadXml(await file.text(), ws);
    } else if (name.endsWith('.json')) {
      loadJson(await file.text(), ws);
    } else {
      const unzipped = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const program = unzipped['program.json'];
      if (!program) throw new LoadError(t("program.json が ZIP の中に見つかりませんでした"));
      loadJson(new TextDecoder('utf-8').decode(program), ws);
    }
  } catch (e) {
    if (e instanceof LoadError) throw e;
    throw new LoadError(t("ファイルを読み込めませんでした"));
  }
}

/** 旧版の localStorage 保存 ("LastRun" など) のように、XML か JSON かが分からない文字列を読み込む */
export function loadProgramText(text: string, ws: Blockly.Workspace): void {
  if (text.trim().startsWith('<')) loadXml(text, ws);
  else loadJson(text, ws);
}

function loadXml(text: string, ws: Blockly.Workspace): void {
  const dom = Blockly.utils.xml.textToDom(text);
  ws.clear();
  Blockly.Xml.domToWorkspace(dom, ws);
}

function loadJson(text: string, ws: Blockly.Workspace): void {
  const data = JSON.parse(text);
  ws.clear();
  Blockly.serialization.workspaces.load(data, ws);
}

/** ブラウザにファイルとして保存させる */
export function downloadBlob(data: Uint8Array | string, fileName: string, type: string): void {
  const blob = new Blob([data as BlobPart], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
