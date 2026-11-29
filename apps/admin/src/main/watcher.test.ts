import { describe, expect, it } from 'vitest';
import { PendingWatcher } from './watcher.js';

/** タイマーを自分で進められる、確認の見張り */
function harness() {
  const state = { counts: [] as (number | null)[], notified: [] as number[], errors: [] as (string | null)[], checks: 0 };
  const queue: (number | null | Error)[] = [];
  let timer: { fn: () => void; ms: number } | null = null;
  const cleared: unknown[] = [];

  const watcher = new PendingWatcher({
    check: async () => {
      state.checks++;
      const v = queue.length > 0 ? queue.shift()! : 0;
      if (v instanceof Error) throw v;
      return v;
    },
    onCount: (c) => state.counts.push(c),
    onNotify: (c) => state.notified.push(c),
    onError: (m) => state.errors.push(m),
    setTimer: (fn, ms) => (timer = { fn, ms }),
    clearTimer: (h) => {
      cleared.push(h);
      if (h === timer) timer = null;
    },
  });
  return {
    watcher,
    state,
    /** 次の確認の結果を並べる */
    results: (...r: (number | null | Error)[]) => queue.push(...r),
    /** 予約されているタイマーを鳴らして、その確認が終わるまで待つ */
    async tick() {
      const t = timer;
      expect(t, 'タイマーが予約されていない').not.toBeNull();
      timer = null;
      t!.fn();
      await flush();
    },
    get timer() {
      return timer;
    },
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('PendingWatcher', () => {
  it('始めるとすぐ確認する。たまっている申請があれば、1 回だけ知らせる。次の確認は、間隔 (分) あとに予約する', async () => {
    const h = harness();
    h.results(3);
    h.watcher.start(2, true);
    await flush();
    expect(h.state.checks).toBe(1);
    expect(h.state.notified).toEqual([3]);
    expect(h.state.counts).toEqual([3]);
    expect(h.timer?.ms).toBe(2 * 60_000);
  });

  it('最初が 0 件なら、知らせない。そのあと増えたら知らせる', async () => {
    const h = harness();
    h.results(0, 0, 1);
    h.watcher.start(1, true);
    await flush();
    await h.tick();
    expect(h.state.notified).toEqual([]);
    await h.tick();
    expect(h.state.notified).toEqual([1]);
  });

  it('同じ件数では、何度も知らせない。増えたときだけ知らせる', async () => {
    const h = harness();
    h.results(2, 2, 2, 3, 3);
    h.watcher.start(1, true);
    await flush();
    for (let i = 0; i < 4; i++) await h.tick();
    expect(h.state.notified).toEqual([2, 3]);
  });

  it('件数が減ったら (承認・却下した)、それを新しい基準にする。次に増えたら、また知らせる', async () => {
    const h = harness();
    h.results(3, 1, 1, 2);
    h.watcher.start(1, true);
    await flush();
    await h.tick(); // 3 → 1 (減った。知らせない)
    await h.tick(); // 1 のまま
    expect(h.state.notified).toEqual([3]);
    await h.tick(); // 1 → 2 (基準の 1 より増えた)
    expect(h.state.notified).toEqual([3, 2]);
  });

  it('全部片づけて 0 件になったあと、1 件来たら、知らせる', async () => {
    const h = harness();
    h.results(2, 0, 1);
    h.watcher.start(1, true);
    await flush();
    await h.tick();
    await h.tick();
    expect(h.state.notified).toEqual([2, 1]);
  });

  it('通知を切っていても、件数は知らせ続ける (画面・トレイの表示用)。基準も進める', async () => {
    const h = harness();
    h.results(2, 2, 3);
    h.watcher.start(1, false);
    await flush();
    await h.tick();
    await h.tick();
    expect(h.state.notified).toEqual([]);
    expect(h.state.counts).toEqual([2, 2, 3]);
  });

  it('設定がなくて確認できない (null) ときは、件数 null を知らせるだけ。エラーにしない', async () => {
    const h = harness();
    h.results(null, null);
    h.watcher.start(1, true);
    await flush();
    await h.tick();
    expect(h.state.counts).toEqual([null, null]);
    expect(h.state.errors).toEqual([]);
    expect(h.state.notified).toEqual([]);
  });

  it('つながらないとき、1 回だけ知らせる。つながり直したら、それも 1 回だけ。その後も確認は続く', async () => {
    const h = harness();
    h.results(1, new Error('A'), new Error('B'), new Error('C'), 1);
    h.watcher.start(1, true);
    await flush();
    for (let i = 0; i < 4; i++) await h.tick();
    expect(h.state.errors).toEqual(['A', null]); // 続けて失敗しても、最初の 1 回だけ。回復で null
    expect(h.state.counts).toEqual([1, null, null, null, 1]);
    expect(h.timer).not.toBeNull();
    // つながらなかった間も、前に知らせた件数が基準のまま。同じ 1 件では、また知らせない
    expect(h.state.notified).toEqual([1]);
  });

  it('止めると、予約を取り消して、それ以上確認しない。やり直すと、すぐ確認する', async () => {
    const h = harness();
    h.results(0);
    h.watcher.start(1, true);
    await flush();
    h.watcher.stop();
    expect(h.timer).toBeNull();
    const checks = h.state.checks;
    h.results(0);
    h.watcher.start(5, true); // 設定を変えて、やり直す
    await flush();
    expect(h.state.checks).toBe(checks + 1);
    expect(h.timer?.ms).toBe(5 * 60_000);
  });

  it('確認中に、もう一度「今すぐ」を押しても、重ならない。押したあとは、間隔を数え直す', async () => {
    const h = harness();
    h.watcher.start(1, true);
    const second = h.watcher.checkNow(); // 1 回目がまだ終わっていない
    await flush();
    await second;
    expect(h.state.checks).toBe(1);
    await h.watcher.checkNow();
    expect(h.state.checks).toBe(2);
    expect(h.timer).not.toBeNull();
  });

  it('始める前・止めたあとに「今すぐ」を押しても、次の確認を勝手に予約しない', async () => {
    const h = harness();
    await h.watcher.checkNow();
    expect(h.timer).toBeNull();
  });
});
