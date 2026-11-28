// 試合の記録 (審判の MatchRecord) を、盤面のコマ (Blockly CHaser の盤面の部品が受け取る形) に並べる。
// 記録を審判で最初から再生し直すので、表示される盤面は、試合で実際に起きたものと同じになる。

import { toLegacyMap } from '@blockly-chaser/engine';
import type { BoardUpdate } from '@blockly-chaser/runtime';
import { Match, parseCommand, type MatchRecord } from '@league/referee';

export interface Frame {
  board: BoardUpdate;
  /** このコマで行動した側と、そのコマンド (最初のコマは null) */
  by: { side: 'cool' | 'hot'; cmd: string } | null;
}

export function framesOf(record: MatchRecord): Frame[] {
  const match = new Match(record.map);
  const snap = (effect?: BoardUpdate['effect']): BoardUpdate => {
    const s = match.view();
    return {
      mapData: toLegacyMap(s),
      coolScore: s.players.cool.score,
      hotScore: s.players.hot.score,
      turnsLeft: s.turnsLeft,
      ...(effect ? { effect } : {}),
    };
  };
  const frames: Frame[] = [{ board: snap(), by: null }];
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
    frames.push({ board: snap(effect), by: { side: e.side, cmd: e.cmd } });
  }
  return frames;
}
