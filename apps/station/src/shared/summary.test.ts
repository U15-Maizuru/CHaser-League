import { describe, expect, it } from 'vitest';
import type { WatchState } from '../../../watcher/src/state.js';
import type { ServiceStatus } from './ipc.js';
import { FinishNotice, summarize } from './summary.js';

const ON: ServiceStatus = { state: 'running', message: '動いています' };
const OFF: ServiceStatus = { state: 'stopped', message: '止まっています' };
const w = (state: 'ranking' | 'candidates' | 'capped' | 'done', o: Partial<WatchState> = {}, waiting = 0, candidates = 0): WatchState => ({
  matches: { state, waiting, candidates, longestWaitMs: null, lastPairAt: 1, priority: 0 },
  busy: false,
  paused: false,
  backupAt: 1,
  backedUp: true,
  error: null,
  ...o,
});

describe('いまの状態の文', () => {
  it('試合中は、残りの件数を出す。控えだけになったら、そう書く', () => {
    expect(summarize(w('ranking', {}, 5), ON, ON)).toMatchObject({ tone: 'work', title: '試合をしています', detail: expect.stringContaining('あと 5 件') });
    expect(summarize(w('candidates', {}, 0, 2), ON, ON).detail).toContain('残りは控えの試合です (あと 2 件)');
    // 実行プログラムが止まっていれば、「試合をしています」とは書かない
    expect(summarize(w('ranking', {}, 5), ON, { state: 'waiting', message: 'Docker が動いていません' })).toMatchObject({ tone: 'wait', detail: expect.stringContaining('Docker') });
  });

  it('「PC を切ってもかまいません」は、終わって、バックアップが取れたときだけ', () => {
    const ok = '切ってもかまいません';
    expect(summarize(w('done'), ON, ON).detail).toContain(ok);
    expect(summarize(w('capped', {}, 3), ON, ON)).toMatchObject({ title: '今日の分の試合は終わりました', detail: expect.stringContaining(ok) });
    for (const s of [w('ranking'), w('done', { backedUp: false }), w('done', { error: '取れません' }), w('done', { busy: true }), w('done', { paused: true }), w('done', { matches: null }), null]) {
      expect(summarize(s, ON, ON).detail).not.toContain(ok);
    }
    expect(summarize(w('done'), OFF, ON).detail).not.toContain(ok);
  });
});

describe('終わりの知らせ', () => {
  it('試合が残っているのを見たあとで終わったときに、1 回だけ。はじめから終わっていれば、知らせない', () => {
    const n = new FinishNotice();
    expect([null, w('done'), w('done')].map((x) => n.update(x))).toEqual([false, false, false]);
    expect([w('ranking', {}, 1), w('done', { backedUp: false }), w('done'), w('done'), w('ranking'), w('done')].map((x) => n.update(x))).toEqual([false, false, true, false, false, false]);
  });
});
