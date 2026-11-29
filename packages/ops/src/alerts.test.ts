import { describe, expect, it } from 'vitest';
import { ExpiryAlert, RunnerAlert } from './alerts.js';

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

describe('ExpiryAlert: 公開と受付の期限の 1 日前を、1 回ずつ知らせる', () => {
  const H = 3_600_000;
  const make = () => {
    const calls: [string, number][] = [];
    return { calls, alert: new ExpiryAlert({ onSoon: (k, h) => calls.push([k, h]) }) };
  };
  const none = { publicRanking: null, apply: null };

  it('期限が 1 日より先なのを見たあと、1 日以内になったときに、1 回だけ知らせる (あと何時間かをつけて)', () => {
    const { calls, alert } = make();
    const until = 1_000 * H;
    alert.update({ ...none, publicRanking: until }, until - 100 * H);
    alert.update({ ...none, publicRanking: until }, until - 25 * H);
    expect(calls).toEqual([]);
    alert.update({ ...none, publicRanking: until }, until - 23 * H - 1);
    expect(calls).toEqual([['publicRanking', 24]]);
    alert.update({ ...none, publicRanking: until }, until - 10 * H);
    expect(calls).toHaveLength(1); // 同じ期限では、もう知らせない
  });

  it('始めたときに、すでに 1 日以内の短い時間は、知らせない。公開と受付は、別々に数える', () => {
    const { calls, alert } = make();
    const now = 5_000 * H;
    alert.update({ publicRanking: now + 3 * H, apply: now + 100 * H }, now);
    alert.update({ publicRanking: now + 3 * H, apply: now + 100 * H }, now + 1 * H);
    expect(calls).toEqual([]);
    alert.update({ publicRanking: now + 3 * H, apply: now + 100 * H }, now + 80 * H);
    expect(calls).toEqual([['apply', 20]]);
  });

  it('期限を延ばしたら、また知らせる。やめたら (null)・過ぎたら、状態を忘れる', () => {
    const { calls, alert } = make();
    const u1 = 500 * H;
    alert.update({ ...none, apply: u1 }, 100 * H);
    alert.update({ ...none, apply: u1 }, u1 - 2 * H);
    expect(calls).toHaveLength(1);
    const u2 = u1 + 720 * H; // 延ばした
    alert.update({ ...none, apply: u2 }, u1 - 1 * H);
    alert.update({ ...none, apply: u2 }, u2 - 10 * H);
    expect(calls).toHaveLength(2);
    alert.update(none, u2 - 5 * H); // やめた
    alert.update({ ...none, apply: u2 }, u2 - 4 * H); // 1 日以内のものを、あとから見ても、知らせない
    expect(calls).toHaveLength(2);
  });

  it('reset のあとは、状態を忘れる (1 日より先を見直すまで、知らせない)', () => {
    const { calls, alert } = make();
    const until = 900 * H;
    alert.update({ ...none, apply: until }, until - 50 * H);
    alert.reset();
    alert.update({ ...none, apply: until }, until - 10 * H);
    expect(calls).toEqual([]);
  });
});
