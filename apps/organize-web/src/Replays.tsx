// 対戦の記録の再生 (計画 5 章)。担当の講座の人が出た、最近の対戦を、盤面だけで再生する (Bot のログは出さない)。
// 盤面は、Blockly CHaser の部品 (apps/web の GameBoard) をそのまま使う。重いので、開いたときに読み込む (main の外に分ける)。

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { GameBoard } from '@blockly-chaser-web/components/GameBoard';
import { api, type PairDetail, type PairSummary } from './api';
import { framesOf, reasonText } from './replay';
import { ErrorBox, useAction } from './ui';
import { jstDate } from './logic';

const SPEEDS = [1, 4, 16] as const;

function Game({ game, names }: { game: PairDetail['games'][number]; names: Record<string, string> }): ReactNode {
  const frames = useMemo(() => framesOf(game.record), [game]);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(4);
  const last = frames.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (i >= last) return void setPlaying(false);
    const timer = setTimeout(() => setI((v) => Math.min(last, v + 1)), 400 / speed);
    return () => clearTimeout(timer);
  }, [playing, i, last, speed]);

  const r = game.result;
  const winner = r.winner === 'draw' ? null : names[r.winner === 'cool' ? game.cool : game.hot];
  return (
    <div className="replay">
      <p className="muted small">{i === last ? `${winner ? `${winner} の勝ち` : '引き分け'} (${reasonText(r.reason)})` : '再生すると、最後に結果がわかります'}</p>
      <div className="replay__board">
        <GameBoard board={frames[i]!.board} coolName={names[game.cool] ?? game.cool} hotName={names[game.hot] ?? game.hot} end={i === last ? { winner: r.winner, info: reasonText(r.reason) } : null} />
      </div>
      <div className="row">
        <button type="button" className="btn small" onClick={() => (setPlaying(false), setI(0))} aria-label="最初へ">
          ⏮
        </button>
        <button type="button" className="btn small" onClick={() => (setPlaying(false), setI((v) => Math.max(0, v - 1)))} aria-label="1 手戻る">
          ◀
        </button>
        <button type="button" className="btn small primary" onClick={() => (i >= last ? (setI(0), setPlaying(true)) : setPlaying((p) => !p))}>
          {playing ? '止める' : '再生'}
        </button>
        <button type="button" className="btn small" onClick={() => (setPlaying(false), setI((v) => Math.min(last, v + 1)))} aria-label="1 手進む">
          ▶
        </button>
        {SPEEDS.map((s) => (
          <button key={s} type="button" className={speed === s ? 'btn small primary' : 'btn small'} aria-pressed={speed === s} onClick={() => setSpeed(s)}>
            ×{s}
          </button>
        ))}
      </div>
      <input className="replay__slider" type="range" min={0} max={last} value={i} onChange={(e) => (setPlaying(false), setI(Number(e.target.value)))} aria-label="手の位置" />
      <p className="muted small">
        {i} / {last} 手
      </p>
    </div>
  );
}

function Pair({ id, onClose }: { id: string; onClose: () => void }): ReactNode {
  const [pair, setPair] = useState<PairDetail | null>(null);
  const { error, run } = useAction();
  useEffect(() => void run(async () => setPair(await api.pair(id))), [id, run]);
  return (
    <div>
      <button type="button" className="btn small" onClick={onClose}>
        ← 対戦の一覧
      </button>
      <ErrorBox message={error} />
      {pair ? (
        <>
          <p className="muted small">{jstDate(pair.at)} — 同じマップで、先手と後手を入れ替えて 2 試合しました。</p>
          {pair.games.map((g, idx) => (
            <div key={idx}>
              <h3>{idx + 1} 試合目</h3>
              <Game game={g} names={pair.names} />
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}

export default function Replays({ group }: { group: number }): ReactNode {
  const [pairs, setPairs] = useState<PairSummary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => void run(async () => setPairs(await api.pairs(group))), [group, run]);
  if (open) return <Pair id={open} onClose={() => setOpen(null)} />;
  return (
    <>
      <ErrorBox message={error} />
      {pairs === null ? (
        <p className="muted">{busy ? '読み込んでいます…' : ''}</p>
      ) : pairs.length === 0 ? (
        <p className="muted">対戦の記録はありません。</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>日付</th>
              <th>対戦</th>
              <th>結果</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {pairs.map((p) => (
              <tr key={p.id}>
                <td>{jstDate(p.at)}</td>
                <td>
                  {p.a.name} 対 {p.b.name}
                </td>
                <td>
                  {p.scoreA > 1 ? `${p.a.name} の勝ち` : p.scoreA < 1 ? `${p.b.name} の勝ち` : '引き分け'} ({p.scoreA} - {2 - p.scoreA})
                </td>
                <td>
                  <button type="button" className="btn small" onClick={() => setOpen(p.id)}>
                    再生
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
