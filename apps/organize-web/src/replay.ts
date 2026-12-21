// 試合の記録 (審判の MatchRecord) を、盤面のコマ (Blockly CHaser の盤面の部品が受け取る形) に並べる。
// 出典: apps/league-web/src/replay.ts と同じ決まり (主催者の画面は、リーグの画面を読み込まないので、ここに置く)。

import { boardOf, type BoardUpdate } from '@blockly-chaser/runtime';
import { Match, parseCommand, type MatchRecord } from '@league/referee';

export interface Frame {
  board: BoardUpdate;
}

export function framesOf(record: MatchRecord): Frame[] {
  const match = new Match(record.map);
  const snap = (effect?: BoardUpdate['effect']): BoardUpdate => boardOf(match.view(), effect);
  const frames: Frame[] = [{ board: snap() }];
  for (const e of record.entries) {
    if ('forfeit' in e) {
      match.forfeit(e.side, e.forfeit);
      continue;
    }
    match.step(e.side, e.cmd);
    const cmd = parseCommand(e.cmd);
    // get_ready は盤面を変えないので、コマにしない
    if (!cmd || cmd.kind === 'ready') continue;
    const effect: BoardUpdate['effect'] =
      cmd.kind === 'look' ? { t: 'l', p: e.side, d: cmd.dir } : cmd.kind === 'search' ? { t: 's', p: e.side, d: cmd.dir } : { t: 'r', p: e.side };
    frames.push({ board: snap(effect) });
  }
  return frames;
}

/** 決着の理由 (審判の reason) */
const REASON: Record<string, string> = {
  score: 'スコア',
  attack: 'アタック',
  block: 'ブロック衝突',
  trapped: 'ブロック閉じ込め',
  violation: '反則',
  timeout: '時間切れ',
  crash: 'プログラムの停止',
};

export function reasonText(reason: string): string {
  return REASON[reason] ?? reason;
}
