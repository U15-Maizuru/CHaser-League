import { describe, expect, it } from 'vitest';
import { RunnerAlert } from './alerts.js';

describe('実行プログラムの止まった通知', () => {
  const MIN = 60_000;
  const setup = () => {
    const events: string[] = [];
    const alert = new RunnerAlert({ onStale: (m) => events.push(`止まった ${m}`), onRecovered: () => events.push('戻った') }, 10);
    return { alert, events };
  };

  it('10 分以上通信がないと 1 回だけ知らせ、戻ったら 1 回だけ知らせる', () => {
    const { alert, events } = setup();
    const now = 1_000_000_000;
    alert.update({ lastSeenAt: now - 3 * MIN }, now); // 通信がある
    alert.update({ lastSeenAt: now - 9 * MIN }, now); // まだ
    expect(events).toEqual([]);
    alert.update({ lastSeenAt: now - 12 * MIN }, now);
    alert.update({ lastSeenAt: now - 13 * MIN }, now + MIN); // 続けて止まっていても、もう知らせない
    expect(events).toEqual(['止まった 12']);
    alert.update({ lastSeenAt: now + 2 * MIN }, now + 3 * MIN); // 戻った
    alert.update({ lastSeenAt: now + 4 * MIN }, now + 5 * MIN);
    expect(events).toEqual(['止まった 12', '戻った']);
    alert.update({ lastSeenAt: now + 5 * MIN }, now + 30 * MIN); // また止まったら、また知らせる
    expect(events).toEqual(['止まった 12', '戻った', '止まった 25']);
  });

  it('まだ一度も通信がない (null) ときは知らせない。reset で、状態を忘れる', () => {
    const { alert, events } = setup();
    alert.update({ lastSeenAt: null }, 1_000_000_000);
    expect(events).toEqual([]);
    alert.update({ lastSeenAt: 1_000_000_000 - 20 * MIN }, 1_000_000_000);
    alert.reset();
    alert.update({ lastSeenAt: 1_000_000_000 - 21 * MIN }, 1_000_000_000);
    expect(events).toEqual(['止まった 20', '止まった 21']);
  });
});
