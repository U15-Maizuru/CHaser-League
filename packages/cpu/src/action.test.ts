import { describe, expect, it } from 'vitest';
import { ActionCpu } from './action.js';

const FLOOR = [0, 0, 0, 0, 0, 0, 0, 0, 0];

describe('ActionCpu', () => {
  it('隣に敵がいれば攻撃する (保留なし)', () => {
    const cpu = new ActionCpu({});
    expect(cpu.decide([0, 0, 0, 0, 0, 1, 0, 0, 0])).toEqual({ type: 'attack', dir: 'right' });
  });

  it('攻撃の優先順位は 上 → 左 → 右 → 下', () => {
    expect(new ActionCpu({}).decide([0, 1, 0, 1, 0, 1, 0, 1, 0])).toEqual({ type: 'attack', dir: 'top' });
    expect(new ActionCpu({}).decide([0, 0, 0, 1, 0, 1, 0, 1, 0])).toEqual({ type: 'attack', dir: 'left' });
  });

  it('holdAttack の間は攻撃せず、敵と反対側の壁でない方へ逃げる', () => {
    const cpu = new ActionCpu({ holdAttack: 2 }, () => 0);
    // 敵は右。上は壁、左と下は空き → 逃げ先は left か bottom
    const act = cpu.decide([0, 2, 0, 0, 0, 1, 0, 0, 0]);
    expect(act.type).toBe('move');
    expect(['left', 'bottom']).toContain(act.dir);
  });

  it('holdAttack を使い切ると、次は攻撃する', () => {
    const cpu = new ActionCpu({ holdAttack: 1 }, () => 0);
    const around = [0, 0, 0, 0, 0, 1, 0, 0, 0];
    expect(cpu.decide(around).type).toBe('move');
    expect(cpu.decide(around)).toEqual({ type: 'attack', dir: 'right' });
  });

  it('逃げ場がなければ攻撃する (旧版は未定義の方向を返していた)', () => {
    const cpu = new ActionCpu({ holdAttack: 3 }, () => 0);
    const act = cpu.decide([0, 2, 0, 2, 0, 1, 0, 2, 0]);
    expect(act).toEqual({ type: 'attack', dir: 'right' });
  });

  it('敵が斜めにいる最初のターンは索敵 (look) で様子を見る', () => {
    const act = new ActionCpu({}).decide([1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(act).toEqual({ type: 'look', dir: 'bottom' });
  });

  it('隣のアイテムへ向かって動く', () => {
    const act = new ActionCpu({}).decide([0, 0, 0, 0, 0, 0, 0, 3, 0]);
    expect(act).toEqual({ type: 'move', dir: 'bottom' });
  });

  it('壁の方向へは動かない (四方が開けた場所を100回試す)', () => {
    for (let i = 0; i < 100; i++) {
      const cpu = new ActionCpu({}, Math.random);
      const act = cpu.decide([0, 2, 0, 2, 0, 0, 0, 0, 0]);
      if (act.type === 'move') expect(['right', 'bottom']).toContain(act.dir);
    }
  });

  it('何度呼んでも例外を出さず、必ず方向を返す', () => {
    const cpu = new ActionCpu({ item: 10, holdAttack: 3, naname: 0 });
    for (let i = 0; i < 300; i++) {
      const view = FLOOR.map((_, k) => (k === 4 ? 0 : [0, 0, 0, 2, 3, 1][Math.floor(Math.random() * 6)]!));
      const act = cpu.decide(view);
      expect(['top', 'bottom', 'left', 'right']).toContain(act.dir);
    }
  });
});
