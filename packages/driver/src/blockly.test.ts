// Blockly が生成した JavaScript の Bot (隔離なし・ローカルの Node + JS-Interpreter)。
import { describe, expect, it } from 'vitest';
import { generateLeagueMap } from '@league/referee';
import { playMatch } from './index.js';
import { emulateTemplate, fixture } from './test-support.js';

describe('Blockly (JavaScript) Bot (隔離なし・この PC の Node)', () => {
  it('Blockly 生成コードのテンプレートが、Python のテンプレートと全く同じ試合になる (言語をまたいで同じ結果)', async () => {
    for (const seed of [1, 2, 3]) {
      const map = generateLeagueMap(seed);
      const expected = emulateTemplate(map);
      const jsFirst = await playMatch({ map, cool: fixture('blockly_template.js'), hot: fixture('template.py') });
      expect(jsFirst.result, `js(cool) vs py(hot) seed ${seed}`).toEqual(expected.result());
      expect(jsFirst.record.entries, `seed ${seed}`).toEqual(expected.record().entries);
      const pyFirst = await playMatch({ map, cool: fixture('template.py'), hot: fixture('blockly_template.js') });
      expect(pyFirst.result, `py(cool) vs js(hot) seed ${seed}`).toEqual(expected.result());
    }
  }, 120_000);

  it('ランダム移動・look・search を使うプログラムが、最後まで動く (反則や異常終了にならない)', async () => {
    const played = await playMatch({ map: generateLeagueMap(5), cool: fixture('blockly_random.js'), hot: fixture('template.py') });
    expect(['score', 'block', 'attack', 'trapped']).toContain(played.result.reason);
  }, 60_000);

  it('方向を間違えるなどでエラーになったら、その側の負け (crash)。エラーはログに残る', async () => {
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('blockly_crash.js'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'crash' });
    expect(played.logs.cool).toContain('方向が正しくありません');
  }, 30_000);

  it('get_ready の前に行動すると、反則負け', async () => {
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('blockly_noready.js'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'violation', detail: 'action before get_ready' });
  }, 30_000);

  it('無限ループで応答しないプログラムは、時間切れで負け', async () => {
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('template.py'), hot: fixture('js_loop.js'), turnTimeoutMs: 500 });
    expect(played.result).toMatchObject({ winner: 'cool', reason: 'timeout' });
  }, 30_000);

  it('JS-Interpreter の外 (process / require など) は見えない', async () => {
    const map = generateLeagueMap(3);
    const played = await playMatch({ map, cool: fixture('js_escape.js'), hot: fixture('template.py') });
    const report = /ESCAPE_REPORT (.*)/.exec(played.logs.cool)?.[1] ?? '';
    for (const key of ['process', 'require', 'global', 'module', 'Buffer']) {
      expect(report, key).toContain(`${key}=undefined`);
    }
    expect(report).not.toContain('=object');
    expect(report).not.toContain('=function');
    expect(report).not.toContain('chain=object');
  }, 30_000);
});
