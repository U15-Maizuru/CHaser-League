import { describe, expect, it } from 'vitest';
import { DAY_MS, League, type Entry, type GameOutcome, type PairPlan, type PairRecord } from './index.js';

/** 日本時間 2026-11-16 (月曜) 12:00 */
const NOW = Date.UTC(2026, 10, 16, 3, 0);
const MIN = 60_000;

/** a が先手の試合と、b が先手の試合。winner: a が勝つ / b が勝つ / 引き分け (2試合とも同じ結果) */
function games(plan: PairPlan, winner: 'a' | 'b' | 'draw', reason = 'score', durationMs = 8000): [GameOutcome, GameOutcome] {
  const w1 = winner === 'draw' ? 'draw' : winner === 'a' ? 'cool' : 'hot';
  const w2 = winner === 'draw' ? 'draw' : winner === 'a' ? 'hot' : 'cool';
  return [
    { cool: plan.a, hot: plan.b, winner: w1, reason, durationMs },
    { cool: plan.b, hot: plan.a, winner: w2, reason, durationMs },
  ];
}

function setup(names: string[], config = {}, now = NOW): League {
  const league = new League({ ...config }, () => 0.5);
  for (const n of names) league.submit({ id: n, userId: `u-${n}`, name: n, now });
  return league;
}

/** テスト用: 収束済み (試合数が多く、RD が小さい) にする */
function converge(league: League, id: string, now: number, rd = 45): void {
  const e = league.entry(id) as Entry;
  e.games = 60;
  e.rd = rd;
  e.ratedAt = now;
}

/** テスト用: League の中の、試合の記録の置き場 (型の外から、置く・空にする。記録が期限で消えたあとの状態を作るため) */
const pairsOf = (league: League): PairRecord[] => (league as unknown as { pairs: PairRecord[] }).pairs;

/** テスト用: 2 つの Entry の試合の記録 */
function pairRecord(a: string, b: string, at: number): PairRecord {
  const rated = { a: { rating: 1500, rd: 1 }, b: { rating: 1500, rd: 1 } };
  return { id: `${a}-${b}`, at, a, b, seed: 1, games: [] as unknown as PairRecord['games'], scoreA: 1, before: rated, after: rated };
}

function nextPlan(league: League, now: number): PairPlan {
  const r = league.plan(now);
  if (r.kind !== 'pair') throw new Error(`pair を期待したが idle (${r.reason})`);
  return r.plan;
}

describe('参加者', () => {
  it('2人未満なら、対戦しない', () => {
    const league = setup(['a']);
    expect(league.plan(NOW)).toMatchObject({ kind: 'idle', reason: 'no-entries' });
  });

  it('提出し直すと、古い提出は退役し、レーティングを引き継ぐ (RD は大きめに戻る)', () => {
    const league = setup(['a1', 'b']);
    const old = league.entry('a1') as Entry;
    old.rating = 1700;
    old.rd = 60;
    old.ratedAt = NOW;
    const next = league.submit({ id: 'a2', userId: 'u-a1', name: 'a2', now: NOW });
    expect(league.entry('a1')?.status).toBe('retired');
    expect(next.rating).toBe(1700);
    expect(next.rd).toBeGreaterThanOrEqual(league.config.newVersionRd);
    expect(league.plan(NOW)).toMatchObject({ kind: 'pair' }); // a2 と b
  });

  it('removeUser: 全部の版が退役していて、試合の記録に出てこない人だけ、全部の版を消せる (相手の Entry と戦績は変わらない)', () => {
    const league = setup(['a1', 'b', 'c']);
    league.submit({ id: 'a2', userId: 'u-a1', name: 'a2', now: NOW }); // a1 は退役、a2 が現役
    // 現役の版がある間は消せない
    expect(league.removeUser('u-a1')).toBe(false);
    league.retire('a2');
    // 試合の記録に出てくる間は、消せない
    const plan = nextPlan(league, NOW);
    const ids = [plan.a, plan.b];
    league.applyPairResult(plan, games(plan, 'a'), NOW + MIN);
    const other = ids.find((id) => id !== 'a2' && id !== 'a1');
    expect(other).toBeDefined();
    // 記録が期限で消えたあと (retentionDays より後に、別の記録が入って、古い記録が外れる)
    pairsOf(league).length = 0;
    const before = { ...(league.entry('b') as Entry) };
    expect(league.removeUser('u-a1')).toBe(true);
    expect(league.entry('a1')).toBeUndefined();
    expect(league.entry('a2')).toBeUndefined();
    expect(league.entry('b')).toEqual(before);
    // 何度呼んでもよい。いない人は、消すものがないので true
    expect(league.removeUser('u-a1')).toBe(true);
  });

  it('pruneOldVersions: 現役の版 + 古い版 keepOld 件を残し、それより古い版を消す。記録に出てくる版・現役の版・基準 Bot・ほかの人は消さない', () => {
    const league = setup(['b']);
    const t = (i: number): number => NOW + i * MIN;
    for (let i = 1; i <= 6; i++) league.submit({ id: `u-a.${i}`, userId: 'u-a', name: 'a', now: t(i) }); // 6 版。6 が現役
    league.addAnchor({ id: 'anchor.x', name: 'X', rating: 1400, now: NOW });
    // 3 件残す → 現役 (6) + 古い 3 件 (5, 4, 3)。1 と 2 が消える
    expect(league.pruneOldVersions(3).sort()).toEqual(['u-a.1', 'u-a.2']);
    expect(league.allEntries().filter((e) => e.userId === 'u-a').map((e) => e.id).sort()).toEqual(['u-a.3', 'u-a.4', 'u-a.5', 'u-a.6']);
    expect(league.entry('u-a.6')?.status).toBe('active');
    expect(league.entry('b')).toBeDefined();
    expect(league.entry('anchor.x')).toBeDefined();
    expect(league.pruneOldVersions(3)).toEqual([]); // 何度呼んでもよい

    // 試合の記録に出てくる古い版は、消さない
    const league2 = setup([]);
    for (let i = 1; i <= 4; i++) league2.submit({ id: `u-a.${i}`, userId: 'u-a', name: 'a', now: t(i) });
    league2.submit({ id: 'b.1', userId: 'u-b', name: 'b', now: t(5) });
    pairsOf(league2).push(pairRecord('u-a.1', 'b.1', t(5)));
    expect(league2.pruneOldVersions(1)).toEqual(['u-a.2']); // 3 (古い 1 件) と 4 (現役) を残す。1 は記録に出るので残る
    expect(league2.entry('u-a.1')).toBeDefined();
  });

  it('removeUser: 記録に出てくる間は、false。基準 Bot は消さない', () => {
    const league = setup(['a', 'b']);
    const plan = nextPlan(league, NOW);
    league.applyPairResult(plan, games(plan, 'a'), NOW + MIN);
    league.retire('a');
    expect(league.removeUser('u-a')).toBe(false);
    expect(league.entry('a')).toBeDefined();
    league.addAnchor({ id: 'anchor.x', name: 'X', rating: 1400, now: NOW });
    league.retire('anchor.x');
    expect(league.removeUser('anchor:anchor.x')).toBe(false);
    expect(league.entry('anchor.x')).toBeDefined();
  });

  it('一定期間、接続も提出もない人は、対戦の対象から外れる', () => {
    const league = setup(['a', 'b']);
    const later = NOW + (league.config.activeWithinDays + 1) * DAY_MS;
    expect(league.plan(later)).toMatchObject({ kind: 'idle', reason: 'no-entries' });
    league.touch('a', later);
    league.touch('b', later);
    expect(league.plan(later)).toMatchObject({ kind: 'pair' });
  });

  it('外れるまでの日数は設定できる (activeWithinDays)', () => {
    const league = setup(['a', 'b'], { activeWithinDays: 90 });
    expect(league.plan(NOW + 89 * DAY_MS)).toMatchObject({ kind: 'pair' });
    expect(league.plan(NOW + 91 * DAY_MS)).toMatchObject({ kind: 'idle', reason: 'no-entries' });
    expect(() => new League({ activeWithinDays: 0 })).toThrow();
    // あとから変えられる (管理者の操作)
    league.setActiveWithinDays(100);
    expect(league.plan(NOW + 91 * DAY_MS)).toMatchObject({ kind: 'pair' });
    expect(() => league.setActiveWithinDays(0)).toThrow();
  });
});

describe('対戦の選び方', () => {
  it('新人 (試合数が少ない) を優先する', () => {
    const league = setup(['old1', 'old2', 'old3', 'old4', 'newbie']);
    for (const id of ['old1', 'old2', 'old3', 'old4']) converge(league, id, NOW);
    for (let i = 0; i < 3; i++) {
      const plan = nextPlan(league, NOW);
      expect([plan.a, plan.b]).toContain('newbie');
      league.applyPairResult(plan, games(plan, 'draw', 'score', 100), NOW + i * MIN);
    }
  });

  it('全員が収束していれば、何も実行しない (負荷ゼロ)', () => {
    const league = setup(['a', 'b', 'c']);
    for (const id of ['a', 'b', 'c']) converge(league, id, NOW);
    expect(league.plan(NOW)).toMatchObject({ kind: 'idle', reason: 'satisfied' });
  });

  it('同じユーザーの提出同士は対戦させない', () => {
    const league = setup(['a', 'b']);
    league.submit({ id: 'a2', userId: 'u-a', name: 'a2', now: NOW }); // a は退役、a2 が有効
    const plan = nextPlan(league, NOW);
    expect(new Set([plan.a, plan.b])).toEqual(new Set(['a2', 'b']));
  });

  it('組み込みの AI も、参加者と同じように、試合でレーティングが動く (固定の物差しではない)', () => {
    const league = setup(['p']);
    league.addAnchor({ id: 'anchor1', name: '基準', rating: 1400, now: NOW });
    const plan = nextPlan(league, NOW);
    expect(new Set([plan.a, plan.b])).toEqual(new Set(['p', 'anchor1']));
    league.applyPairResult(plan, games(plan, plan.a === 'p' ? 'a' : 'b'), NOW + MIN);
    expect(league.entry('anchor1')!.rating).toBeLessThan(1400); // 参加者に負けたので下がる
    expect((league.entry('p') as Entry).rating).toBeGreaterThan(1500);
  });

  it('参加者がいなくても、組み込みの AI どうしで対戦して、レーティングが動く', () => {
    const league = setup([]);
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1400, now: NOW });
    league.addAnchor({ id: 'anchor2', name: 'B', rating: 1400, now: NOW });
    const plan = nextPlan(league, NOW);
    expect(new Set([plan.a, plan.b])).toEqual(new Set(['anchor1', 'anchor2']));
    league.applyPairResult(plan, games(plan, 'a'), NOW + MIN);
    expect(league.entry(plan.a)!.rating).toBeGreaterThan(1400);
    expect(league.entry(plan.b)!.rating).toBeLessThan(1400);
    expect(league.ranking(NOW + MIN).anchors).toHaveLength(2);
  });
});

describe('新しいプログラムを軸にする', () => {
  /** 落ち着いた 4 人と、プログラムを入れ替えた人 (u-old1 → new) */
  function withNew(): League {
    const league = setup(['old1', 'old2', 'old3', 'old4', 'old5']);
    for (const id of ['old1', 'old2', 'old3', 'old4', 'old5']) converge(league, id, NOW);
    league.submit({ id: 'new', userId: 'u-old1', name: 'new', now: NOW });
    return league;
  }

  it('試合は、新しいプログラムのためだけにする。落ち着いた相手の点数は動かさず、落ち着いたら試合をやめる', () => {
    const league = withNew();
    const before = ['old2', 'old3', 'old4', 'old5'].map((id) => ({ ...league.entry(id)! }));
    let now = NOW;
    let n = 0;
    for (; n < 200; n++) {
      const r = league.plan(now);
      if (r.kind !== 'pair') {
        if (league.isSettled(league.entry('new')!, now)) break;
        now += DAY_MS; // 1 日の上限に当たったら、次の日へ
        continue;
      }
      expect([r.plan.a, r.plan.b]).toContain('new');
      league.applyPairResult(r.plan, games(r.plan, n % 2 ? 'a' : 'b', 'score', 100), now);
      now += MIN;
    }
    expect(league.isSettled(league.entry('new')!, now)).toBe(true);
    expect(league.plan(now + DAY_MS)).toMatchObject({ kind: 'idle', reason: 'satisfied' });
    for (const b of before) {
      const e = league.entry(b.id)!;
      expect([e.rating, e.rd]).toEqual([b.rating, b.rd]);
      expect(e.games).toBeGreaterThan(b.games); // 成績には数える
    }
  });

  it('新しいプログラムが 2 本あるときも、落ち着いた相手を優先する', () => {
    const league = withNew();
    league.submit({ id: 'new2', userId: 'u-old2', name: 'new2', now: NOW });
    const plan = nextPlan(league, NOW);
    expect([plan.a, plan.b].filter((id) => id.startsWith('new'))).toHaveLength(1);
  });

  it('全員が新しいとき (リーグの始まり・講習会) は、新しいどうしで対戦して、両方の点数を動かす', () => {
    const league = setup(['a', 'b']);
    const plan = nextPlan(league, NOW);
    league.applyPairResult(plan, games(plan, 'a'), NOW);
    expect(league.entry(plan.a)!.rating).toBeGreaterThan(1500);
    expect(league.entry(plan.b)!.rating).toBeLessThan(1500);
  });

  it('時間がたっても、落ち着いたプログラムの試合は増えない', () => {
    const league = setup(['a', 'b'], { activeWithinDays: 365 });
    for (const id of ['a', 'b']) converge(league, id, NOW);
    expect(league.plan(NOW + 300 * DAY_MS)).toMatchObject({ kind: 'idle', reason: 'satisfied' });
  });

  it('控えと許可待ちの人は、ゆるい基準 (trialRdTarget) で落ち着いたとみなす', () => {
    const league = withNew();
    const c = league.submit({ id: 'c', userId: 'u-old3', name: 'c', now: NOW, candidate: true }) as Entry;
    const r = league.entry('new') as Entry;
    for (const e of [c, r]) Object.assign(e, { games: 10, rd: 70 });
    expect(league.isSettled(c, NOW)).toBe(true);
    expect(league.isSettled(r, NOW)).toBe(false);
    league.setAnchorsOnly((u) => u === 'u-old1');
    expect(league.isSettled(r, NOW)).toBe(true);
  });
});

describe('プログラムを入れ替えた人の順位', () => {
  it('順位がついていた人は、入れ替えても順位表に残る (配置試合までは fresh)。はじめての人は、配置試合まで順位がつかない', () => {
    const league = setup(['a', 'b', 'c']);
    for (const id of ['a', 'b']) converge(league, id, NOW);
    expect(league.progressOf('a', NOW)).toEqual({ state: 'settled', gamesLeft: 0 });
    expect(league.progressOf('c', NOW)).toEqual({ state: 'placement', gamesLeft: 10 });
    league.submit({ id: 'a2', userId: 'u-a', name: 'a', now: NOW });
    const r = league.ranking(NOW);
    expect(r.ranked.find((x) => x.id === 'a2')).toMatchObject({ fresh: true, games: 0 });
    expect(r.ranked.find((x) => x.id === 'b')?.fresh).toBeUndefined();
    expect(league.progressOf('a2', NOW)).toEqual({ state: 'fresh', gamesLeft: 10 });
    // 続けて入れ替えても残る
    league.submit({ id: 'a3', userId: 'u-a', name: 'a', now: NOW + MIN });
    expect(league.ranking(NOW + MIN).ranked.map((x) => x.id)).toContain('a3');
    // 配置試合に達すると、印は消える。落ち着くまでは「まだ動く」
    (league.entry('a3') as Entry).games = 10;
    expect(league.ranking(NOW + MIN).ranked.find((x) => x.id === 'a3')?.fresh).toBeUndefined();
    expect(league.progressOf('a3', NOW + MIN)).toEqual({ state: 'moving', gamesLeft: 0 });
    // 順位のついていない人が入れ替えても、順位はつかない
    league.submit({ id: 'c2', userId: 'u-c', name: 'c', now: NOW });
    expect(league.ranking(NOW).ranked.map((x) => x.id)).not.toContain('c2');
  });
});

describe('結果の反映', () => {
  it('勝った方が上がり、負けた方が下がる。2試合とも記録され、同じマップのシードが使われる', () => {
    const league = setup(['a', 'b']);
    const plan = nextPlan(league, NOW);
    const rec = league.applyPairResult(plan, games(plan, 'a'), NOW + MIN);
    expect(rec.scoreA).toBe(2);
    expect(league.entry(plan.a)!.rating).toBeGreaterThan(1500);
    expect(league.entry(plan.b)!.rating).toBeLessThan(1500);
    expect(league.entry(plan.a)).toMatchObject({ games: 2, wins: 2 });
    expect(league.entry(plan.b)).toMatchObject({ games: 2, losses: 2 });
    expect(rec.games[0].cool).toBe(plan.a);
    expect(rec.games[1].cool).toBe(plan.b);
    expect(rec.seed).toBe(plan.seed);
  });

  it('先手・後手が plan と合わない結果は受け付けない', () => {
    const league = setup(['a', 'b']);
    const plan = nextPlan(league, NOW);
    const bad = games(plan, 'a');
    bad[0] = { ...bad[0], cool: plan.b, hot: plan.a };
    expect(() => league.applyPairResult(plan, bad, NOW)).toThrow('先手・後手');
  });

  it('プログラムの異常 (時間切れ・異常終了・反則) で負け続けると、対戦から外れる', () => {
    const league = setup(['bad', 'ok1', 'ok2']);
    for (let i = 0; i < 12 && league.entry('bad')?.status === 'active'; i++) {
      const r = league.plan(NOW + i * 10 * MIN);
      if (r.kind !== 'pair') break;
      const badIsA = r.plan.a === 'bad';
      if (r.plan.a !== 'bad' && r.plan.b !== 'bad') {
        league.applyPairResult(r.plan, games(r.plan, 'draw'), NOW + i * 10 * MIN);
        continue;
      }
      league.applyPairResult(r.plan, games(r.plan, badIsA ? 'b' : 'a', 'crash'), NOW + i * 10 * MIN);
    }
    expect(league.entry('bad')?.status).toBe('suspended');
    expect(league.entry('bad')?.suspendedReason).toContain('連続');
    const plan = nextPlan(league, NOW + DAY_MS); // 次の日 (残りの 2 人が、1 日の組み合わせの上限に当たらないように)
    expect([plan.a, plan.b]).not.toContain('bad');
  });

  it('スコアで負けただけなら (プログラムの異常でなければ)、何度負けても外れない', () => {
    const league = setup(['weak', 'strong'], { maxPairsPerPairPerDay: 100, dutyCycle: 1, burstSeconds: 100_000 });
    for (let i = 0; i < 10; i++) {
      const plan = nextPlan(league, NOW + i * 10 * MIN);
      league.applyPairResult(plan, games(plan, plan.a === 'weak' ? 'b' : 'a'), NOW + i * 10 * MIN);
    }
    expect(league.entry('weak')?.status).toBe('active');
  });
});

describe('負荷の制御', () => {
  it('稼働率の予算: 使い切ると待たされ、時間が経つと再開する', () => {
    // 稼働率 10%、貯められるのは 20 秒ぶんまで。1ペアは 16 秒 (8 秒 × 2試合)
    const league = setup(['a', 'b'], { dutyCycle: 0.1, burstSeconds: 20, initialGameSeconds: 8, maxPairsPerPairPerDay: 100 });
    const plan = nextPlan(league, NOW);
    league.applyPairResult(plan, games(plan, 'draw'), NOW);
    const wait = league.plan(NOW);
    expect(wait).toMatchObject({ kind: 'idle', reason: 'budget' });
    // 残り 4 秒ぶん → あと 12 秒ぶん必要 → 稼働率 10% なので約 120 秒待つ
    if (wait.kind === 'idle') expect(wait.retryAfterMs).toBeGreaterThanOrEqual(100_000);
    expect(league.plan(NOW + 60_000)).toMatchObject({ kind: 'idle', reason: 'budget' });
    expect(league.plan(NOW + 130_000)).toMatchObject({ kind: 'pair' });
  });

  it('予算を使いすぎた (試合が見積もりより長かった) ぶんは、次の対戦が遅れることで返す', () => {
    const league = setup(['a', 'b'], { dutyCycle: 0.1, burstSeconds: 20, initialGameSeconds: 5, maxPairsPerPairPerDay: 100 });
    const plan = nextPlan(league, NOW);
    league.applyPairResult(plan, games(plan, 'draw', 'score', 60_000), NOW); // 120 秒かかった
    expect(league.loadStatus(NOW).tokensSeconds).toBeLessThan(0);
    expect(league.plan(NOW + 600_000)).toMatchObject({ kind: 'idle', reason: 'budget' });
  });

  it('1日の試合数の上限に達すると、翌日の0時 (日本時間) まで待つ', () => {
    const league = setup(['a', 'b', 'c'], { maxGamesPerDay: 4, dutyCycle: 1, burstSeconds: 10_000, maxPairsPerPairPerDay: 100 });
    for (let i = 0; i < 2; i++) {
      const plan = nextPlan(league, NOW + i * MIN);
      league.applyPairResult(plan, games(plan, 'draw', 'score', 100), NOW + i * MIN);
    }
    const r = league.plan(NOW + 3 * MIN);
    expect(r).toMatchObject({ kind: 'idle', reason: 'daily-cap' });
    // 翌日 0:00 JST (= 15:00 UTC) まで。12:00 JST なら約12時間
    if (r.kind === 'idle') expect(r.retryAfterMs).toBeGreaterThan(11 * 60 * MIN);
    expect(league.plan(NOW + 13 * 60 * MIN)).toMatchObject({ kind: 'pair' });
  });

  it('1人あたりの1日の試合数の上限: 超える人は選ばれない', () => {
    const league = setup(['a', 'b'], { maxGamesPerPlayerPerDay: 2, dutyCycle: 1, burstSeconds: 10_000 });
    const plan = nextPlan(league, NOW);
    league.applyPairResult(plan, games(plan, 'draw', 'score', 100), NOW);
    // 「終わり」ではなく「今日の分は終わり」。まだ試合が要るので
    expect(league.plan(NOW + MIN)).toMatchObject({ kind: 'idle', reason: 'daily-cap' });
    expect(league.workStatus(NOW + MIN)).toMatchObject({ state: 'capped', waiting: 2 });
    expect(league.plan(NOW + 13 * 60 * MIN)).toMatchObject({ kind: 'pair' }); // 翌日は再開
  });

  it('既定では、稼働率の上限で待たない (動かせる時間に、続けて試合をする)', () => {
    const league = setup(['a', 'b', 'c', 'd']);
    for (let i = 0; i < 6; i++) {
      const plan = nextPlan(league, NOW + i * 60_000);
      league.applyPairResult(plan, games(plan, 'draw', 'score', 30_000), NOW + (i + 1) * 60_000);
    }
  });

  it('残りの試合の状態: 順位表の試合 → 控えの試合 → 終わり。待っている人の数と、いちばん長い待ち時間が出る', () => {
    const league = setup(['p1', 'p2']);
    league.ensureAnchor({ id: 'ai', name: 'AI', rating: 1500, now: NOW });
    league.setCandidateLimit(() => 1);
    league.submit({ id: 'c1', userId: 'u-p1', name: 'p1', now: NOW, candidate: true });
    converge(league, 'ai', NOW);
    expect(league.workStatus(NOW + 90 * MIN)).toEqual({ state: 'ranking', waiting: 2, candidates: 1, longestWaitMs: 90 * MIN });
    expect([nextPlan(league, NOW).a, nextPlan(league, NOW).b]).not.toContain('c1'); // 控えは後回し
    converge(league, 'p1', NOW);
    converge(league, 'p2', NOW);
    expect(league.workStatus(NOW)).toEqual({ state: 'candidates', waiting: 0, candidates: 1, longestWaitMs: null });
    expect([nextPlan(league, NOW).a, nextPlan(league, NOW).b]).toContain('c1');
    converge(league, 'c1', NOW);
    expect(league.workStatus(NOW)).toEqual({ state: 'done', waiting: 0, candidates: 0, longestWaitMs: null });
    expect(league.plan(NOW)).toMatchObject({ kind: 'idle', reason: 'satisfied' });
  });

  it('AI は、プログラムの印が変わったときだけ測り直す (レーティングは引き継ぐ)。前の版の保存 (印なし) では、覚えるだけ', () => {
    const league = setup(['p1']);
    const ai = { id: 'ai', name: 'AI', rating: 1500, now: NOW };
    league.ensureAnchor(ai);
    converge(league, 'p1', NOW);
    converge(league, 'ai', NOW);
    (league.entry('ai') as Entry).rating = 1620;
    league.ensureAnchor({ ...ai, program: 'v1' }); // はじめて印がつく
    league.ensureAnchor({ ...ai, program: 'v1' });
    expect(league.workStatus(NOW).state).toBe('done');
    league.ensureAnchor({ ...ai, program: 'v2' });
    expect(league.entry('ai')).toMatchObject({ rating: 1620, rd: 120, games: 0, program: 'v2' });
    // 測り直しの試合が組まれ、AI の側だけが動く。保存しても印は残る
    const saved = League.fromJSON(JSON.parse(JSON.stringify(league.toJSON())), {}, () => 0.5);
    saved.ensureAnchor({ ...ai, program: 'v2' });
    const before = saved.entry('p1')!.rating;
    const plan = nextPlan(saved, NOW);
    saved.applyPairResult(plan, games(plan, 'draw'), NOW);
    expect(saved.entry('ai')).toMatchObject({ games: 2 });
    expect(saved.entry('ai')!.rating).not.toBe(1620);
    expect(saved.entry('p1')!.rating).toBe(before);
  });

  it('優先にした人の試合が、先に組まれる。落ち着いたら自動で外れ、待っていない人は優先にできない', () => {
    const league = setup(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    league.ensureAnchor({ id: 'ai', name: 'AI', rating: 1500, now: NOW });
    converge(league, 'h', NOW);
    expect(league.setPriority(['u-g', 'u-h', 'u-いない人'], true, NOW)).toBe(1); // 落ち着いた人・いない人は、優先にならない
    expect([league.isPriority('u-g'), league.isPriority('u-h'), league.priorityCount()]).toEqual([true, false, 1]);
    for (let i = 0; i < 5; i++) {
      const plan = nextPlan(league, NOW + i * MIN);
      expect([plan.a, plan.b]).toContain('g'); // 最初の 10 試合は、続けて g の試合
      league.applyPairResult(plan, games(plan, 'draw'), NOW + i * MIN);
    }
    // 保存しても残る。プログラムを入れ替えても、待っているあいだは続く
    const saved = League.fromJSON(JSON.parse(JSON.stringify(league.toJSON())), {}, () => 0.5);
    expect(saved.isPriority('u-g')).toBe(true);
    saved.submit({ id: 'g2', userId: 'u-g', name: 'g', now: NOW + 10 * MIN });
    expect(saved.isPriority('u-g')).toBe(true);
    converge(saved, 'g2', NOW + 10 * MIN);
    const plan = nextPlan(saved, NOW + 11 * MIN);
    saved.applyPairResult(plan, games(plan, 'draw'), NOW + 11 * MIN);
    expect(saved.isPriority('u-g')).toBe(false);
    expect(saved.toJSON().priority).toBeUndefined();
    // 手でやめる
    expect(league.setPriority(['u-g', 'u-a'], false, NOW)).toBe(1);
    expect(league.priorityCount()).toBe(0);
  });

  it('優先は、控えの試合には効かない。止めている人は、優先にできない', () => {
    const league = setup(['a', 'b']);
    league.ensureAnchor({ id: 'ai', name: 'AI', rating: 1500, now: NOW });
    league.setCandidateLimit(() => 1);
    league.submit({ id: 'c', userId: 'u-a', name: 'a', now: NOW, candidate: true });
    league.setPriority(['u-a'], true, NOW);
    expect([nextPlan(league, NOW).a, nextPlan(league, NOW).b]).not.toContain('c');
    league.setStopped((u) => u === 'u-b');
    expect(league.setPriority(['u-b'], true, NOW)).toBe(0);
  });

  it('対戦の相手がいない人は、待っている人に数えない', () => {
    const league = setup(['a']);
    expect(league.workStatus(NOW)).toEqual({ state: 'done', waiting: 0, candidates: 0, longestWaitMs: null });
  });

  it('同じ2人の対戦は、1日あたり maxPairsPerPairPerDay ペアまで', () => {
    const league = setup(['a', 'b'], { maxPairsPerPairPerDay: 2, dutyCycle: 1, burstSeconds: 10_000 });
    for (let i = 0; i < 2; i++) {
      const plan = nextPlan(league, NOW + i * MIN);
      league.applyPairResult(plan, games(plan, 'draw', 'score', 100), NOW + i * MIN);
    }
    expect(league.plan(NOW + 3 * MIN)).toMatchObject({ kind: 'idle' });
  });

  it('1人の遅いプログラムが、実行環境を占有できない (1日に使える実行時間の上限)', () => {
    const league = setup(['slow', 'x', 'y'], { maxSecondsPerPlayerPerDay: 100, dutyCycle: 1, burstSeconds: 10_000, maxPairsPerPairPerDay: 100 });
    let slowGames = 0;
    for (let i = 0; i < 20; i++) {
      const r = league.plan(NOW + i * MIN);
      if (r.kind !== 'pair') break;
      const involvesSlow = r.plan.a === 'slow' || r.plan.b === 'slow';
      league.applyPairResult(r.plan, games(r.plan, 'draw', 'score', involvesSlow ? 60_000 : 100), NOW + i * MIN);
      if (involvesSlow) slowGames += 2;
    }
    // 1ペアで 120 秒使うので、上限 (100 秒) を超えた時点で、それ以上は選ばれない
    expect(slowGames).toBe(2);
  });

  it('実行環境の不具合は、レーティングを動かさず、待ち時間が指数的に伸びる。成功すると戻る', () => {
    const league = setup(['a', 'b']);
    const d1 = league.recordInfraError(NOW);
    const d2 = league.recordInfraError(NOW + d1);
    expect(d2).toBe(d1 * 2);
    expect(league.plan(NOW + d1)).toMatchObject({ kind: 'idle', reason: 'backoff' });
    const plan = nextPlan(league, NOW + d1 + d2 + 1);
    league.applyPairResult(plan, games(plan, 'draw', 'score', 100), NOW + d1 + d2 + 1);
    expect(league.recordInfraError(NOW + 10 * MIN)).toBe(d1); // 成功したので、最初に戻った
  });
});

describe('ランキング', () => {
  function played(): League {
    const league = setup(['a', 'b', 'c'], { dutyCycle: 1, burstSeconds: 100_000, maxPairsPerPairPerDay: 100 });
    // a と b が 2ペア (各4試合)、c は a と1ペア (2試合)
    const pairs: [string, string, 'a' | 'b'][] = [
      ['a', 'b', 'a'],
      ['a', 'b', 'a'],
      ['a', 'c', 'a'],
    ];
    pairs.forEach(([x, y, w], i) => {
      const plan: PairPlan = { pairId: `p${i + 1}`, a: x, b: y, seed: i, estimatedSeconds: 10 };
      league.applyPairResult(plan, games(plan, w, 'score', 100), NOW + i * MIN);
    });
    return league;
  }

  it('通算: 配置試合数 (10) に達するまでは暫定。順位は rating − 2×RD で決まる', () => {
    const r = played().ranking(NOW + 10 * MIN);
    expect(r.ranked).toEqual([]);
    expect(r.provisional.map((x) => x.id)).toContain('a');
    const a = r.provisional.find((x) => x.id === 'a')!;
    expect(a.score).toBeCloseTo(a.rating - 2 * a.rd, 6);
  });

  it('退役・停止した提出と、基準 Bot は、順位に載らない', () => {
    const league = played();
    league.suspend('b', 'test');
    league.addAnchor({ id: 'anchor', name: '基準', rating: 1500, now: NOW });
    const ids = [...league.ranking(NOW + 10 * MIN).ranked, ...league.ranking(NOW + 10 * MIN).provisional].map((x) => x.id);
    expect(ids).not.toContain('b');
    expect(ids).not.toContain('anchor');
  });
});

describe('管理者の操作: 名前の変更と復帰', () => {
  it('renameEntry: 表示名だけ変わる。基準 Bot の名前は変えない', () => {
    const league = setup(['a']);
    league.addAnchor({ id: 'anchor.x', name: 'X', rating: 1400, now: NOW });
    league.renameEntry('a', 'あたらしい名前');
    league.renameEntry('anchor.x', '勝手な名前');
    expect(league.entry('a')?.name).toBe('あたらしい名前');
    expect(league.entry('anchor.x')?.name).toBe('X');
  });

  it('resume: 停止を解いて、対戦に戻す。停止していないものは変えない', () => {
    const league = setup(['a', 'b']);
    league.suspend('a', '管理者が外した');
    expect(league.plan(NOW)).toMatchObject({ kind: 'idle', reason: 'no-entries' });
    league.resume('a');
    expect(league.entry('a')).toMatchObject({ status: 'active', consecutiveFailures: 0 });
    expect(league.entry('a')?.suspendedReason).toBeUndefined();
    expect(league.plan(NOW)).toMatchObject({ kind: 'pair' });
    league.retire('b');
    league.resume('b'); // 退役は戻さない
    expect(league.entry('b')?.status).toBe('retired');
  });
});

describe('基準 Bot', () => {
  it('ensureAnchor: なければ定義の値で作り、あれば名前だけ更新する (起動のたびに呼べる。試合で動いた値は、定義に戻さない)', () => {
    const league = setup(['a']);
    league.ensureAnchor({ id: 'anchor.x', name: 'X', rating: 1400, now: NOW });
    const again = league.ensureAnchor({ id: 'anchor.x', name: 'X2', rating: 1450, now: NOW + MIN });
    expect(again).toMatchObject({ name: 'X2', rating: 1400, fixed: true, status: 'active' }); // 定義の値 (1450) には変えない
    expect(league.allEntries().filter((e) => e.fixed)).toHaveLength(1);
    expect(() => league.ensureAnchor({ id: 'a', name: 'a', rating: 1500, now: NOW })).toThrow(); // 参加者の ID とは混ぜない
    // 参加者が1人でも、基準 Bot となら対戦できる。試合で動いた値は、次の ensureAnchor で定義の値に戻らない
    const r = league.plan(NOW);
    expect(r.kind).toBe('pair');
    if (r.kind !== 'pair') return;
    league.applyPairResult(r.plan, games(r.plan, r.plan.a === 'a' ? 'a' : 'b'), NOW); // 参加者 a が勝つ
    const moved = league.entry('anchor.x')!.rating;
    expect(moved).toBeLessThan(1400);
    league.ensureAnchor({ id: 'anchor.x', name: 'X2', rating: 1450, now: NOW + 2 * MIN });
    expect(league.entry('anchor.x')!.rating).toBe(moved);
  });

  it('定義から消えた基準 Bot は退役する。ランキングには、基準 Bot が別枠で載り、順位はつかない', () => {
    const league = setup(['a']);
    league.ensureAnchor({ id: 'anchor.x', name: 'X', rating: 1400, now: NOW });
    league.ensureAnchor({ id: 'anchor.y', name: 'Y', rating: 1600, now: NOW });
    const r = league.ranking(NOW);
    expect(r.anchors.map((x) => x.id)).toEqual(['anchor.y', 'anchor.x']); // レーティングの高い順
    expect(r.anchors.every((x) => x.rank === 0)).toBe(true);
    expect([...r.ranked, ...r.provisional].map((x) => x.id)).not.toContain('anchor.x');
    league.retireMissingAnchors(new Set(['anchor.y']));
    expect(league.ranking(NOW).anchors.map((x) => x.id)).toEqual(['anchor.y']);
    expect(league.entry('anchor.x')?.status).toBe('retired');
  });
});

describe('保存と復元', () => {
  it('toJSON → fromJSON で、同じ状態から同じ次の対戦を選ぶ', () => {
    const league = setup(['a', 'b', 'c', 'd']);
    for (let i = 0; i < 3; i++) {
      const plan = nextPlan(league, NOW + i * 10 * MIN);
      league.applyPairResult(plan, games(plan, 'a'), NOW + i * 10 * MIN);
    }
    const restored = League.fromJSON(JSON.parse(JSON.stringify(league.toJSON())), {}, () => 0.5);
    const t = NOW + 60 * MIN;
    expect(restored.plan(t)).toEqual(league.plan(t));
    expect(restored.ranking(t)).toEqual(league.ranking(t));
    expect(restored.loadStatus(t)).toEqual(league.loadStatus(t));
  });

  it('古い対戦記録は、保存期間を過ぎると消える (メモリを使い続けない)', () => {
    const league = setup(['a', 'b'], { retentionDays: 2, dutyCycle: 1, burstSeconds: 100_000, maxPairsPerPairPerDay: 100 });
    for (let day = 0; day < 5; day++) {
      const t = NOW + day * DAY_MS;
      league.touch('a', t);
      league.touch('b', t);
      const plan = nextPlan(league, t);
      league.applyPairResult(plan, games(plan, 'draw', 'score', 100), t);
    }
    expect(league.allPairs().length).toBeLessThanOrEqual(3);
  });
});

describe('組み込みの AI とだけ対戦する人 (確かめる前の人など)', () => {
  function withAnchors(): League {
    const league = setup(['new', 'p1', 'p2']);
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1100, now: NOW });
    league.addAnchor({ id: 'anchor2', name: 'B', rating: 1900, now: NOW });
    league.setAnchorsOnly((userId) => userId === 'u-new');
    return league;
  }

  it('ほかの参加者とは組まれず、組み込みの AI とだけ組まれる (レーティングの離れた AI でも)', () => {
    const league = withAnchors();
    let now = NOW;
    let withNew = 0;
    for (let i = 0; i < 40; i++) {
      const r = league.plan(now);
      if (r.kind !== 'pair') break;
      const ids = [r.plan.a, r.plan.b];
      if (ids.includes('new')) {
        withNew += 1;
        expect(ids.some((id) => id.startsWith('anchor'))).toBe(true);
      }
      league.applyPairResult(r.plan, games(r.plan, 'a'), now);
      now += 10 * MIN;
    }
    expect(withNew).toBeGreaterThan(0);
  });

  it('その人の試合は、1 日の合計の上限まで', () => {
    const league = new League({ maxAnchorsOnlyGamesPerDay: 4 }, () => 0.5);
    league.submit({ id: 'new', userId: 'u-new', name: 'new', now: NOW });
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1500, now: NOW });
    league.setAnchorsOnly((userId) => userId === 'u-new');
    let now = NOW;
    for (let i = 0; i < 2; i++) {
      const plan = nextPlan(league, now);
      league.applyPairResult(plan, games(plan, 'a'), now);
      now += 10 * MIN;
    }
    expect(league.plan(now)).toMatchObject({ kind: 'idle' });
    // 次の日は、また組まれる
    expect(league.plan(now + DAY_MS)).toMatchObject({ kind: 'pair' });
  });

  it('確かめが済めば (判定が変われば)、ほかの参加者とも組まれる', () => {
    const league = new League({}, () => 0.5);
    league.submit({ id: 'new', userId: 'u-new', name: 'new', now: NOW });
    league.submit({ id: 'p1', userId: 'u-p1', name: 'p1', now: NOW });
    league.setAnchorsOnly((userId) => userId === 'u-new');
    expect(league.plan(NOW)).toMatchObject({ kind: 'idle' });
    league.setAnchorsOnly(() => false);
    expect(league.plan(NOW)).toMatchObject({ kind: 'pair' });
  });

  it('1 人あたりの 1 日の試合も、少なめの上限まで (全体の上限とは別)', () => {
    const league = new League({ maxAnchorsOnlyGamesPerPlayerPerDay: 4 }, () => 0.5);
    league.submit({ id: 'new', userId: 'u-new', name: 'new', now: NOW });
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1500, now: NOW });
    league.setAnchorsOnly((userId) => userId === 'u-new');
    let now = NOW;
    for (let i = 0; i < 2; i++) {
      const plan = nextPlan(league, now);
      league.applyPairResult(plan, games(plan, 'a'), now);
      now += 10 * MIN;
    }
    expect(league.plan(now)).toMatchObject({ kind: 'idle' });
    // 確かめが済めば、ふつうの上限に戻る (同じ相手との 1 日の上限に当たらないよう、別の相手を足す)
    league.submit({ id: 'p1', userId: 'u-p1', name: 'p1', now });
    league.setAnchorsOnly(() => false);
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const plan = nextPlan(league, now);
      seen.add(plan.a).add(plan.b);
      league.applyPairResult(plan, games(plan, 'a'), now);
      now += 10 * MIN;
    }
    expect(seen).toContain('new');
  });
});

describe('試合を全部止める人 (強い警告で、管理者の許可を待つ人)', () => {
  it('組み込みの AI とも組まれない。止めるのをやめれば、また組まれる', () => {
    const league = setup(['x', 'p1']);
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1500, now: NOW });
    league.setStopped((userId) => userId === 'u-x');
    for (let i = 0; i < 10; i++) {
      const r = league.plan(NOW + i * MIN);
      if (r.kind !== 'pair') break;
      expect([r.plan.a, r.plan.b]).not.toContain('x');
      league.applyPairResult(r.plan, games(r.plan, 'a'), NOW + i * MIN);
    }
    league.setStopped(() => false);
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const r = league.plan(NOW + DAY_MS + i * MIN);
      if (r.kind !== 'pair') break;
      seen.add(r.plan.a).add(r.plan.b);
      league.applyPairResult(r.plan, games(r.plan, 'a'), NOW + DAY_MS + i * MIN);
    }
    expect(seen.has('x')).toBe(true);
  });
});

describe('お休み (しばらくログインもエントリーもない人)', () => {
  it('人ごとの日数は、全体の設定より短くできる (長くはできない)。お休みかを聞ける', () => {
    const league = setup(['short', 'long'], { activeWithinDays: 30 });
    league.setActiveDaysOf((userId) => (userId === 'u-short' ? 14 : userId === 'u-long' ? 60 : undefined));
    const day15 = NOW + 15 * DAY_MS;
    expect(league.isResting('short', day15)).toBe(true);
    expect(league.isResting('long', day15)).toBe(false);
    expect(league.isResting('long', NOW + 31 * DAY_MS)).toBe(true);
    // ログインすれば戻る
    league.touch('short', day15);
    expect(league.isResting('short', day15)).toBe(false);
  });
});

describe('控え (改良した版を、代表に触れずに試す)', () => {
  /** 代表 rep (u-me)、ほかの参加者 p1・p2、組み込みの AI 2 体 */
  function withCandidate(config = {}): League {
    const league = new League({ ...config }, () => 0.5);
    league.submit({ id: 'rep', userId: 'u-me', name: 'me', now: NOW });
    league.submit({ id: 'p1', userId: 'u-p1', name: 'p1', now: NOW });
    league.submit({ id: 'p2', userId: 'u-p2', name: 'p2', now: NOW });
    league.addAnchor({ id: 'anchor1', name: 'A', rating: 1400, now: NOW });
    league.addAnchor({ id: 'anchor2', name: 'B', rating: 1600, now: NOW });
    const rep = league.entry('rep') as Entry;
    rep.rating = 1700;
    rep.rd = 60;
    return league;
  }

  /** 試合を n ペアまで進める (相手は、いつも a の勝ち)。組まれた plan を返す */
  function run(league: League, n: number, from = NOW): PairPlan[] {
    const plans: PairPlan[] = [];
    let now = from;
    for (let i = 0; i < n; i++) {
      const r = league.plan(now);
      if (r.kind !== 'pair') break;
      plans.push(r.plan);
      league.applyPairResult(r.plan, games(r.plan, 'a'), now);
      now += 10 * MIN;
    }
    return plans;
  }

  it('控えを足しても、代表もほかの控えも入れ替わらない。レーティングは代表から始める (RD は大きめ)', () => {
    const league = withCandidate();
    const c1 = league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    const c2 = league.submit({ id: 'c2', userId: 'u-me', name: 'me', now: NOW + MIN, candidate: true });
    expect(league.entry('rep')?.status).toBe('active');
    expect(league.entry('c1')?.status).toBe('active');
    expect(c1.candidate).toBe(true);
    expect(c1.rating).toBe(1700);
    expect(c1.rd).toBe(120);
    expect(c2.rating).toBe(1700);
  });

  it('代表を入れ替えても、控えはそのまま。引き継ぐのは、控えではなく前の代表のレーティング', () => {
    const league = withCandidate();
    const c1 = league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true }) as Entry;
    c1.rating = 1200;
    const rep2 = league.submit({ id: 'rep2', userId: 'u-me', name: 'me', now: NOW + MIN });
    expect(league.entry('rep')?.status).toBe('retired');
    expect(league.entry('c1')?.status).toBe('active');
    expect(rep2.rating).toBe(1700);
  });

  it('代表がいなければ、控えは初期値から始める', () => {
    const league = new League({}, () => 0.5);
    const c = league.submit({ id: 'c', userId: 'u-x', name: 'x', now: NOW, candidate: true });
    expect(c.rating).toBe(1500);
    expect(c.rd).toBe(350);
  });

  it('控えは組み込みの AI とだけ組まれ、控えの側だけレーティングと成績が動く (AI は動かない)', () => {
    const league = withCandidate();
    league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    const before = { ...(league.entry('anchor1') as Entry) };
    const before2 = { ...(league.entry('anchor2') as Entry) };
    const plans = run(league, 60);
    const withCand = plans.filter((p) => p.a === 'c1' || p.b === 'c1');
    expect(withCand.length).toBeGreaterThan(0);
    for (const p of withCand) expect([p.a, p.b].some((id) => id.startsWith('anchor'))).toBe(true);
    const c1 = league.entry('c1') as Entry;
    expect(c1.games).toBe(withCand.length * 2);
    // AI の成績・レーティングは、控えの試合のぶんは動かない (ほかの参加者との試合のぶんだけ動く)
    // (AI どうしの試合は、両方の AI に数が入る)
    const others = plans.filter((p) => !(p.a === 'c1' || p.b === 'c1'));
    const anchorGames = others.reduce((n, p) => n + [p.a, p.b].filter((id) => id.startsWith('anchor')).length * 2, 0);
    const a1 = league.entry('anchor1') as Entry;
    const a2 = league.entry('anchor2') as Entry;
    expect(a1.games - before.games + (a2.games - before2.games)).toBe(anchorGames);
  });

  it('控えは順位表にのらず、参加者の数 (activeEntries) にも数えない', () => {
    const league = withCandidate();
    const c1 = league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true }) as Entry;
    c1.games = 20;
    const rep = league.entry('rep') as Entry;
    rep.games = 20;
    const r = league.ranking(NOW);
    const ids = [...r.ranked, ...r.provisional].map((x) => x.id);
    expect(ids).toContain('rep');
    expect(ids).not.toContain('c1');
    expect(league.loadStatus(NOW).activeEntries).toBe(3);
  });

  it('控えの試合は、1 つあたり・1 人あたり・全体の、1 日の上限まで (許可待ちの人の上限とは別に数える)', () => {
    const league = withCandidate({ maxCandidateGamesPerEntryPerDay: 4, maxCandidateGamesPerUserPerDay: 6, maxAnchorsOnlyGamesPerDay: 2 });
    league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    league.submit({ id: 'c2', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    const plans = run(league, 100);
    const count = (id: string): number => plans.filter((p) => p.a === id || p.b === id).length * 2;
    expect(count('c1')).toBeLessThanOrEqual(4);
    expect(count('c2')).toBeLessThanOrEqual(4);
    expect(count('c1') + count('c2')).toBe(6);
    // 全体の上限
    const all = withCandidate({ maxCandidateGamesPerDay: 4 });
    all.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    all.submit({ id: 'd1', userId: 'u-p1', name: 'p1', now: NOW, candidate: true });
    const plans2 = run(all, 100);
    expect(plans2.filter((p) => [p.a, p.b].some((id) => id === 'c1' || id === 'd1')).length * 2).toBe(4);
  });

  it('数の上限より多い控えは、新しいものから上限の数だけ試合をし、残りはお休み。上限が戻ると、また試合をする', () => {
    const league = withCandidate();
    league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true });
    league.submit({ id: 'c2', userId: 'u-me', name: 'me', now: NOW + MIN, candidate: true });
    league.setCandidateLimit(() => 1);
    expect([...league.benchedCandidates()]).toEqual(['c1']);
    const plans = run(league, 60, NOW + 2 * MIN);
    expect(plans.some((p) => p.a === 'c1' || p.b === 'c1')).toBe(false);
    expect(plans.some((p) => p.a === 'c2' || p.b === 'c2')).toBe(true);
    league.setCandidateLimit(() => 0);
    expect(league.benchedCandidates().size).toBe(2);
    league.setCandidateLimit(() => 2);
    expect(league.benchedCandidates().size).toBe(0);
    // 本人が控えをやめれば (退役)、数に入らない
    league.setCandidateLimit(() => 1);
    league.retire('c2');
    expect(league.benchedCandidates().size).toBe(0);
  });

  it('promoteCandidate: 控えを代表の新しい版にする。前の代表と控えは退役し、レーティングは前の代表から引き継ぐ', () => {
    const league = withCandidate();
    const c1 = league.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW, candidate: true }) as Entry;
    c1.rating = 1900;
    const rep2 = league.promoteCandidate('c1', { id: 'rep2', name: 'me', now: NOW + MIN });
    expect(rep2.candidate).toBeUndefined();
    expect(rep2.rating).toBe(1700);
    expect(rep2.rd).toBe(120);
    expect(league.entry('rep')?.status).toBe('retired');
    expect(league.entry('c1')?.status).toBe('retired');
    expect(() => league.promoteCandidate('c1', { id: 'rep3', name: 'me', now: NOW })).toThrow();
    expect(() => league.promoteCandidate('rep2', { id: 'rep3', name: 'me', now: NOW })).toThrow();
  });

  it('pruneOldVersions: 代表と控えは別々に数える (控えを何度も入れ替えても、代表の古い版は残る)', () => {
    const league = new League({}, () => 0.5);
    league.submit({ id: 'r1', userId: 'u', name: 'u', now: NOW });
    league.submit({ id: 'r2', userId: 'u', name: 'u', now: NOW + 1 });
    for (let i = 0; i < 5; i++) {
      league.submit({ id: `c${i}`, userId: 'u', name: 'u', now: NOW + 10 + i, candidate: true });
      league.retire(`c${i}`);
    }
    const removed = league.pruneOldVersions(1);
    expect(removed.sort()).toEqual(['c0', 'c1', 'c2']);
    expect(league.entry('r1')).toBeDefined();
  });

  it('前の版の保存 (candidate も、控えの試合数もない) から復元できる', () => {
    const league = withCandidate();
    run(league, 4);
    const json = JSON.parse(JSON.stringify(league.toJSON())) as ReturnType<League['toJSON']>;
    delete json.daily.candidates;
    delete json.daily.candidatesByUser;
    const restored = League.fromJSON(json, {}, () => 0.5);
    restored.submit({ id: 'c1', userId: 'u-me', name: 'me', now: NOW + DAY_MS, candidate: true });
    expect(run(restored, 30, NOW + DAY_MS).some((p) => p.a === 'c1' || p.b === 'c1')).toBe(true);
  });
});
