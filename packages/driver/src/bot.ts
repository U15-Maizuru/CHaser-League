// 提出されたプログラム (Bot) の種類と、動かす前の検査・準備。動かし方 (手元か、コンテナか) によらず共通の部分。

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BotLaunch } from './bot-process.js';

/** 動かせる言語 */
export const BOT_LANGUAGES = ['python', 'javascript'] as const;
export type BotLanguage = (typeof BOT_LANGUAGES)[number];

export interface BotSpec {
  /** python: 通常の pyCHaser のプログラム / javascript: Blockly が生成した JavaScript (Blockly CHaser のコード表示と同じ形) */
  language: BotLanguage;
  /** 提出されたプログラム (書き換えずにそのまま動かす) */
  source: string;
  /** Client(name=...) に渡る名前。表示用 */
  name?: string;
}

/** 提出プログラムのサイズの上限 (バイト)。Web の提出受付と、ドライバの両方で検査する */
export const MAX_SOURCE_BYTES = 100_000;

export class BotSourceError extends Error {}

/** 提出プログラムを検査する。問題がなければ null、あれば理由 */
export function checkBotSource(spec: BotSpec): string | null {
  if (typeof spec.source !== 'string') return 'プログラムが文字列ではありません';
  const bytes = Buffer.byteLength(spec.source, 'utf8');
  if (bytes === 0) return 'プログラムが空です';
  if (bytes > MAX_SOURCE_BYTES) return `プログラムが大きすぎます (${bytes} バイト、上限 ${MAX_SOURCE_BYTES} バイト)`;
  if (spec.source.includes('\u0000')) return 'プログラムに NUL 文字が含まれています';
  return null;
}

/** 起動の準備ができた Bot。dir は、試合のあとに消す作業ディレクトリ */
export interface PreparedBot {
  launch: BotLaunch;
  dir: string;
}

/** 提出されたプログラムに渡す引数。argparse で -n の値が '-' で始まっても誤解されないよう、`--name=値` の形にする */
export function botArgs(name: string): string[] {
  return ['--port=2009', `--name=${name}`, '--host=localhost'];
}

const SOURCE_FILE: Record<BotLanguage, string> = { python: 'bot.py', javascript: 'bot.js' };

/** 作業ディレクトリを作り、提出されたプログラムを置く */
export async function writeBotSource(spec: BotSpec): Promise<{ dir: string; file: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'league-bot-'));
  const file = path.join(dir, SOURCE_FILE[spec.language]);
  await fs.writeFile(file, spec.source, 'utf8');
  return { dir, file };
}
