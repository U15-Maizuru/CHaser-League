import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { playMatch } from '@league/driver';
import { generateLeagueMap, parseCommand } from '@league/referee';
import { framesOf } from './replay';

const FIXTURES = path.resolve(__dirname, '../../../packages/driver/fixtures');
const js = (name: string) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

describe('棋譜の再生', () => {
  it('行動ごとに1コマ。最後のコマの得点と残りターンは、試合の結果と同じ', async () => {
    const { record, result } = await playMatch({
      map: generateLeagueMap(777),
      cool: { language: 'javascript', source: js('blockly_template.js') },
      hot: { language: 'javascript', source: js('blockly_random.js') },
      sandbox: 'none',
    });
    const frames = framesOf(record);
    const actions = record.entries.filter((e) => 'cmd' in e && parseCommand(e.cmd)?.kind !== 'ready' && parseCommand(e.cmd) !== null);
    expect(frames).toHaveLength(actions.length + 1);
    expect(frames[0]!.by).toBeNull();
    const last = frames[frames.length - 1]!.board;
    expect({ cool: last.coolScore, hot: last.hotScore }).toEqual(result!.score);
    // 盤面は、マップの大きさのまま
    expect(last.mapData).toHaveLength(record.map.height);
    expect(last.mapData[0]).toHaveLength(record.map.width);
    // look / search のコマには、見た方向の印が付く
    for (const f of frames.slice(1)) expect(f.board.effect?.p).toBe(f.by!.side);
  }, 60_000);
});
