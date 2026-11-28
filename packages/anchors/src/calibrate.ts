// 基準 Bot どうしを総当たりして、勝率を見る (校正用の道具。サービスからは使わない)。
//   pnpm --filter @league/anchors calibrate [ペア数] [最初のシード]
// 隔離なし (ローカルの Python) で動かす。信頼できるコードだけを測る。
// ANCHOR_BOTS_DIR に、フォルダを区切り文字 (Windows は ;、ほかは :) で並べて渡すと、全部のフォルダの .py を総当たりする
// (登録する AI を、同梱の AI と一緒に測るとき)。同じ名前のファイルは、先のフォルダのものを使う。
import fs from 'node:fs';
import path from 'node:path';
import { playMatch } from '@league/driver';
import { generateLeagueMap } from '@league/referee';

const DIRS = (process.env.ANCHOR_BOTS_DIR ?? path.resolve(import.meta.dirname, '../bots')).split(path.delimiter).filter((d) => d !== '');
/** ID → そのファイルのあるフォルダ */
const dirOf = new Map<string, string>();
for (const dir of DIRS) for (const f of fs.readdirSync(dir)) if (f.endsWith('.py') && !dirOf.has(f.slice(0, -3))) dirOf.set(f.slice(0, -3), dir);
const ids = [...dirOf.keys()].sort();
const pairs = Number(process.argv[2] ?? 4);
const seed0 = Number(process.argv[3] ?? 1000);
const source = (id: string): string => fs.readFileSync(path.join(dirOf.get(id)!, `${id}.py`), 'utf8');

type Tally = { score: number; games: number; faults: number; ms: number; turns: number };
const win = new Map<string, number>(); // `${a}>${b}` -> aが取った得点 (勝ち1・引き分け0.5)
const games = new Map<string, number>();
const tally = new Map<string, Tally>(ids.map((id) => [id, { score: 0, games: 0, faults: 0, ms: 0, turns: 0 }]));

for (let i = 0; i < ids.length; i++) {
  for (let j = i + 1; j < ids.length; j++) {
    const a = ids[i]!;
    const b = ids[j]!;
    for (let k = 0; k < pairs; k++) {
      const map = generateLeagueMap(seed0 + k);
      for (const [cool, hot] of [[a, b], [b, a]] as const) {
        const t0 = Date.now();
        const r = await playMatch({ map, cool: { language: 'python', source: source(cool), name: cool }, hot: { language: 'python', source: source(hot), name: hot }, sandbox: 'none' });
        const ms = Date.now() - t0;
        const w = r.result.winner;
        const sa = w === 'draw' ? 0.5 : (w === 'cool') === (cool === a) ? 1 : 0;
        win.set(`${a}>${b}`, (win.get(`${a}>${b}`) ?? 0) + sa);
        games.set(`${a}>${b}`, (games.get(`${a}>${b}`) ?? 0) + 1);
        for (const id of [a, b]) {
          const t = tally.get(id)!;
          t.games += 1;
          t.ms += ms / 2;
          t.turns += r.result.turnsPlayed;
          t.score += id === a ? sa : 1 - sa;
          if (['violation', 'timeout', 'crash'].includes(r.result.reason)) t.faults += 1;
        }
      }
    }
    console.error(`${a} vs ${b}: ${win.get(`${a}>${b}`)} / ${games.get(`${a}>${b}`)}`);
  }
}
// Bradley-Terry でレーティング (差だけに意味がある。400 · log10 の尺度 = Glicko と同じ) を出す
const pair = (a: string, b: string): [number, number] => {
  const x = win.get(`${a}>${b}`);
  if (x !== undefined) return [x, games.get(`${a}>${b}`)!];
  const y = win.get(`${b}>${a}`)!;
  const c = games.get(`${b}>${a}`)!;
  return [c - y, c];
};
let p = Object.fromEntries(ids.map((i) => [i, 1]));
for (let it = 0; it < 1000; it++) {
  const q: Record<string, number> = {};
  for (const i of ids) {
    let w = 0;
    let d = 0;
    for (const j of ids) {
      if (i === j) continue;
      const [ww, c] = pair(i, j);
      w += ww;
      d += c / (p[i]! + p[j]!);
    }
    q[i] = w / d;
  }
  const gm = Math.exp(ids.reduce((sum, i) => sum + Math.log(q[i]!), 0) / ids.length);
  p = Object.fromEntries(ids.map((i) => [i, q[i]! / gm]));
}
for (const i of [...ids].sort((a, b) => p[b]! - p[a]!)) {
  const t = tally.get(i)!;
  console.error(`${i.padEnd(14)} ${(400 * Math.log10(p[i]!)).toFixed(0).padStart(5)}  得点率 ${((100 * t.score) / t.games).toFixed(1)}%  反則等 ${t.faults}  1試合 ${(t.ms / t.games).toFixed(0)}ms`);
}
console.log(JSON.stringify({ ids, pairs, seed0, matrix: Object.fromEntries([...win].map(([k, v]) => [k, [v, games.get(k)]])), tally: Object.fromEntries(tally) }, null, 2));
