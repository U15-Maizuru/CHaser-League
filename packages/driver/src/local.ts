// 隔離なしで、この PC の Python / Node で Bot を動かす。
// **他人の提出コードは、これで動かさないこと。** 自分で書いたプログラムの動作確認・テスト用。

import fs from 'node:fs/promises';
import path from 'node:path';
import { botArgs, writeBotSource, type BotSpec, type PreparedBot } from './bot.js';

const DRIVER_DIR = path.resolve(import.meta.dirname, '..');
const PY_DIR = path.join(DRIVER_DIR, 'py');
const JS_DIR = path.join(DRIVER_DIR, 'js');

/** Windows で python、それ以外で python3 */
export const DEFAULT_PYTHON = process.platform === 'win32' ? 'python' : 'python3';

/** Bot に渡す環境変数。親の環境変数 (トークンなど) は渡さない */
function minimalEnv(): Record<string, string> {
  const keep = ['SystemRoot', 'PATH', 'TEMP', 'TMP', 'LANG'];
  const env: Record<string, string> = {};
  for (const k of keep) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  return env;
}

export interface LocalOptions {
  /** Python の実行ファイル。省略時は DEFAULT_PYTHON */
  python?: string;
}

export async function prepareLocal(spec: BotSpec, options: LocalOptions = {}): Promise<PreparedBot> {
  const { dir, file } = await writeBotSource(spec);
  if (spec.language === 'javascript') {
    // JS-Interpreter の中で動かす起動役。Node 自身のメモリも小さく抑える
    return {
      dir,
      launch: {
        command: process.execPath,
        args: ['--max-old-space-size=64', path.join(JS_DIR, 'launcher.mjs'), file],
        cwd: dir,
        env: minimalEnv(),
      },
    };
  }
  // 起動役と同じく、作業ディレクトリの lib/ にリーグ用の pyCHaser を置く (`from lib.pyCHaser import *` で読まれる)
  await fs.mkdir(path.join(dir, 'lib'));
  await fs.copyFile(path.join(PY_DIR, 'lib', 'pyCHaser.py'), path.join(dir, 'lib', 'pyCHaser.py'));
  return {
    dir,
    launch: {
      command: options.python ?? DEFAULT_PYTHON,
      // -I: 利用者の設定や環境変数に影響されない / -X utf8: 文字コードを固定
      args: ['-I', '-X', 'utf8', path.join(PY_DIR, 'launcher.py'), dir, file, ...botArgs(spec.name ?? 'player')],
      cwd: dir,
      env: minimalEnv(),
    },
  };
}
