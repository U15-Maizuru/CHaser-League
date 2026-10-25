import type { Direction, Side, Verdict } from '@blockly-chaser/engine';

/**
 * プログラムから見たゲームの窓口。ブロックやPythonから呼ばれる get_ready / 移動 / 探査 / ブロック置きを、
 * オンライン(サーバー)とローカル(ブラウザ内の engine)のどちらでも同じ形で呼べるようにする。
 * 返り値は周辺情報を 9 桁(look は 9 桁、search は 9 桁)の数字列にしたもの (旧版の join('') と同じ)。
 */
export interface GameApi {
  /** ルームに参加する (オンラインのみ。ローカルは何もしない) */
  join(roomId: string, name: string): void;
  /** 自分の手番になるまで待ち、周辺情報を返す */
  getReady(): Promise<string>;
  walk(dir: Direction): Promise<string>;
  put(dir: Direction): Promise<string>;
  look(dir: Direction): Promise<string>;
  search(dir: Direction): Promise<string>;
  /** 後始末 (ルームから離れる)。プログラムの終了・停止時に呼ばれる */
  leave(): void;
}

/**
 * 準備 (get_ready) の前や、1ターンに2回目の行動をしようとしたときの案内。
 * 旧版 encode_core.js の stopIfOutOfTurn (v2.7.0+MZ) に相当し、ローカルとオンラインで同じ文言を使う
 */
export const NOT_READY_MESSAGE = '先に「自分のターンを待つ」ブロック (get_ready) を使ってください。行動は1ターンに1回だけです';

/** 勝敗が決まった、または相手が切断した等でゲームが終わったとき、待機中の呼び出しはこれで失敗する */
export class GameEnded extends Error {
  constructor(message = 'ゲームが終了しました') {
    super(message);
    this.name = 'GameEnded';
  }
}

export interface BoardUpdate {
  mapData: number[][];
  coolScore: number;
  hotScore: number;
  turnsLeft: number;
  effect?: { t: 'r' | 'l' | 's'; p: Side; d?: Direction };
}

export interface GameResultEvent {
  winner: Verdict['winner'];
  info: string;
}

/** 画面側が購読するゲームの出来事 */
export interface GameEvents {
  joined?(info: { width: number; height: number; coolName: string; hotName: string }): void;
  board?(update: BoardUpdate, isNew: boolean): void;
  result?(result: GameResultEvent): void;
  error?(message: string): void;
}

export interface RunnerHooks {
  /** alert ブロック等の出力 */
  print(text: string): void;
  /** 実行中のブロックを強調する。null で解除 */
  highlight?(blockId: string | null): void;
  /** 入力ブロック (prompt) */
  prompt?(message: string): Promise<string>;
}

export type EndReason = 'complete' | 'stopped' | 'error';
