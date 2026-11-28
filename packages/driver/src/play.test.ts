import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { generateLeagueMap } from '@league/referee';
import { MAX_SOURCE_BYTES, checkBotSource, playMatch } from './index.js';
import { emulateTemplate, fixture } from './test-support.js';

const python = process.platform === 'win32' ? 'python' : 'python3';
const hasPython = !spawnSync(python, ['--version']).error;

describe.skipIf(!hasPython)('Python Bot (隔離なし・この PC の CPython)', () => {
  it('テンプレートのプログラムが書き換えなしで動き、審判を直接叩いた場合と全く同じ試合になる', async () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const map = generateLeagueMap(seed);
      const played = await playMatch({ map, cool: fixture('template.py'), hot: fixture('template.py'), pythonCommand: python });
      const expected = emulateTemplate(map);
      expect(played.result, `seed ${seed}`).toEqual(expected.result());
      expect(played.record.entries, `seed ${seed}`).toEqual(expected.record().entries);
    }
  }, 60_000);

  it('print() の出力は通信を壊さず、標準エラーのログとして残る', async () => {
    const map = generateLeagueMap(3);
    const played = await playMatch({ map, cool: fixture('printy.py'), hot: fixture('template.py') });
    expect(played.result).toEqual(emulateTemplate(map).result());
    expect(played.logs.cool).toContain('map_info =');
    expect(played.logs.hot).toBe('');
  }, 30_000);

  it('標準出力・標準エラーに大量に出力しても止まらず、保存は上限まで', async () => {
    const map = generateLeagueMap(3);
    const played = await playMatch({ map, cool: fixture('flood.py'), hot: fixture('template.py'), turnTimeoutMs: 3000 });
    expect(played.result).toEqual(emulateTemplate(map).result());
    expect(played.logs.cool.length).toBeLessThanOrEqual(16 * 1024);
  }, 60_000);

  it('ヘルパー (safetyWalk / randomWalk / alongRightHandWalk / look / search) を使うプログラムが最後まで動く', async () => {
    const played = await playMatch({ map: generateLeagueMap(11), cool: fixture('helpers.py'), hot: fixture('template.py') });
    expect(['score', 'block', 'attack', 'trapped']).toContain(played.result.reason);
    expect(played.logs.cool).toBe('');
  }, 30_000);

  it('プログラムが例外で落ちたら、その側の負け (crash)。トレースバックはログに残る', async () => {
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('crash.py'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'crash' });
    expect(played.logs.cool).toContain('わざとエラー');
  }, 30_000);

  it('起動してすぐ終了するプログラムは crash', async () => {
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('exit_early.py'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'crash' });
  }, 30_000);

  it('応答しないプログラムは timeout で負け。試合は止まらず終わる', async () => {
    const started = Date.now();
    const played = await playMatch({
      map: generateLeagueMap(1),
      cool: fixture('template.py'),
      hot: fixture('loop.py'),
      startupTimeoutMs: 3000,
      turnTimeoutMs: 500,
    });
    expect(played.result).toMatchObject({ winner: 'cool', reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);

  it('時間切れで強制終了されたプログラムでも、それまでの print() の出力はログに残る', async () => {
    const played = await playMatch({
      map: generateLeagueMap(1),
      cool: fixture('template.py'),
      hot: fixture('print_then_hang.py'),
      startupTimeoutMs: 3000,
      turnTimeoutMs: 500,
    });
    expect(played.result).toMatchObject({ winner: 'cool', reason: 'timeout' });
    expect(played.logs.hot).toContain('考え中:');
  }, 30_000);

  it('1手に0.3秒かけても、10秒ルール (既定) の範囲内なので、負けない', async () => {
    const map = generateLeagueMap(2, { turnMax: 4 });
    const played = await playMatch({ map, cool: fixture('slow.py'), hot: fixture('template.py'), pythonCommand: python });
    expect(played.result).toEqual(emulateTemplate(map).result());
  }, 30_000);

  it('持ち時間の合計を使い切ると、1手が10秒以内でも時間切れで負けになる', async () => {
    const map = generateLeagueMap(2);
    const played = await playMatch({
      map,
      cool: fixture('slow.py'),
      hot: fixture('template.py'),
      pythonCommand: python,
      thinkBudgetMs: 1500,
    });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'timeout' });
    expect(played.result.detail).toContain('thinking budget exhausted');
    expect(played.result.turnsPlayed).toBeLessThan(10);
  }, 30_000);

  it('応答を待たずに大量に送り続けるプログラムは、溜まる行数の上限で止められ、反則負けになる', async () => {
    const started = Date.now();
    const played = await playMatch({ map: generateLeagueMap(1), cool: fixture('attack_lines.py'), hot: fixture('template.py'), pythonCommand: python });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'violation' });
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 30_000);

  it('大きすぎる・空のプログラムは、起動せずに断る', async () => {
    const big = { language: 'python' as const, source: 'x = 1\n'.repeat(MAX_SOURCE_BYTES), name: 'big' };
    await expect(playMatch({ map: generateLeagueMap(1), cool: big, hot: fixture('template.py') })).rejects.toThrow('大きすぎます');
    expect(checkBotSource({ language: 'python', source: '' })).toContain('空');
    expect(checkBotSource({ language: 'python', source: 'a\u0000b' })).toContain('NUL');
    expect(checkBotSource({ language: 'python', source: 'x = 1' })).toBeNull();
  });
});
