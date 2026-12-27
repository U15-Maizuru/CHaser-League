import { describe, expect, it } from 'vitest';
import { BackupAgeAlert, ExpiryAlert, RunnerAlert, WaitingAlert, waitingText } from './alerts.js';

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
  const none = { publicRanking: null, join: null };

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
    alert.update({ publicRanking: now + 3 * H, join: now + 100 * H }, now);
    alert.update({ publicRanking: now + 3 * H, join: now + 100 * H }, now + 1 * H);
    expect(calls).toEqual([]);
    alert.update({ publicRanking: now + 3 * H, join: now + 100 * H }, now + 80 * H);
    expect(calls).toEqual([['join', 20]]);
  });

  it('期限を延ばしたら、また知らせる。やめたら (null)・過ぎたら、状態を忘れる', () => {
    const { calls, alert } = make();
    const u1 = 500 * H;
    alert.update({ ...none, join: u1 }, 100 * H);
    alert.update({ ...none, join: u1 }, u1 - 2 * H);
    expect(calls).toHaveLength(1);
    const u2 = u1 + 720 * H; // 延ばした
    alert.update({ ...none, join: u2 }, u1 - 1 * H);
    alert.update({ ...none, join: u2 }, u2 - 10 * H);
    expect(calls).toHaveLength(2);
    alert.update(none, u2 - 5 * H); // やめた
    alert.update({ ...none, join: u2 }, u2 - 4 * H); // 1 日以内のものを、あとから見ても、知らせない
    expect(calls).toHaveLength(2);
  });

  it('reset のあとは、状態を忘れる (1 日より先を見直すまで、知らせない)', () => {
    const { calls, alert } = make();
    const until = 900 * H;
    alert.update({ ...none, join: until }, until - 50 * H);
    alert.reset();
    alert.update({ ...none, join: until }, until - 10 * H);
    expect(calls).toEqual([]);
  });
});

const memory = () => {
  let at: number | null = null;
  return { load: () => at, save: (v: number | null) => void (at = v) };
};
const HOUR = 3_600_000;

describe('WaitingAlert', () => {
  it('PC が止まっていて、待っている人がいるときだけ知らせる。待ちがなくなったら、次はまた知らせる', () => {
    const seen: number[] = [];
    const a = new WaitingAlert({ onWaiting: (n) => void seen.push(n), memory: memory() });
    const at = (now: number, waiting: number, lastSeenAt: number | null, state = 'ranking') => a.update({ now, runner: { lastSeenAt }, matches: { state, waiting, longestWaitMs: HOUR } });
    at(HOUR, 2, HOUR); // 動いている
    expect(seen).toEqual([]);
    at(2 * HOUR, 2, HOUR, 'capped'); // 今日はもう進まない
    expect(seen).toEqual([]);
    at(2 * HOUR, 2, HOUR);
    at(3 * HOUR, 5, HOUR);
    expect(seen).toEqual([2]);
    at(4 * HOUR, 0, 4 * HOUR); // 終わった
    at(5 * HOUR, 1, 4 * HOUR);
    expect(seen).toEqual([2, 1]);
  });

  it('まだ PC の問い合わせがないとき (サーバーの再起動のあと) は、10 分待つ。前の版のサーバーでは、知らせない', () => {
    const seen: number[] = [];
    const a = new WaitingAlert({ onWaiting: (n) => void seen.push(n), memory: memory() });
    const s = { runner: { lastSeenAt: null }, matches: { state: 'ranking', waiting: 1, longestWaitMs: 0 } };
    a.update({ now: 0, ...s });
    a.update({ now: 9 * 60_000, ...s });
    expect(seen).toEqual([]);
    a.update({ now: 10 * 60_000, runner: s.runner });
    expect(seen).toEqual([]);
    a.update({ now: 10 * 60_000, ...s });
    expect(seen).toEqual([1]);
  });

  it('待ち時間の文', () => {
    expect(waitingText(3, 6.5 * HOUR)).toBe('新しいプログラムが 3 件、試合を待っています (いちばん長い人で 6 時間)');
    expect(waitingText(1, 0)).toContain('1 時間未満');
    expect(waitingText(1, 72 * HOUR)).toContain('3 日');
  });
});

describe('BackupAgeAlert', () => {
  it('7 日たったら 1 回、そのあとは 7 日ごと。取ったら数え直す。わからなければ知らせない', () => {
    const D = 24 * HOUR;
    const seen: number[] = [];
    const a = new BackupAgeAlert({ onOld: (d) => void seen.push(d), memory: memory() });
    a.update(null, 100 * D);
    a.update(undefined, 100 * D);
    for (const d of [6, 7, 8, 13, 14]) a.update(0, d * D);
    expect(seen).toEqual([7, 14]);
    a.update(15 * D, 15 * D);
    a.update(15 * D, 22 * D);
    expect(seen).toEqual([7, 14, 7]);
  });
});
