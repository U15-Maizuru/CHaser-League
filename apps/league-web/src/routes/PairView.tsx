// 1ペア (同じマップで先手・後手を入れ替えた2試合) の棋譜を、Blockly CHaser の盤面で再生する。

import { LoginBadge } from './LoginBadge';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { GameBoard } from '@blockly-chaser-web/components/GameBoard';
import { api, type Me, type PairDetail } from '../api';
import { dateTime, reasonText } from '../format';
import { t, tf } from '../i18n';
import { framesOf } from '../replay';

const SPEEDS = [1, 4, 16] as const;

function Replay({ game, names, mine, logs }: { game: PairDetail['games'][number]; names: Record<string, string>; mine: Set<string>; logs: string | null }) {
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
  const winnerName = r.winner === 'draw' ? null : names[r.winner === 'cool' ? game.cool : game.hot];
  const me = mine.has(game.cool) ? 'cool' : mine.has(game.hot) ? 'hot' : undefined;

  return (
    <section className="card league-card league-replay">
      {/* 結果は、最後まで再生したときに出す (先に見えると、再生の楽しみがなくなる) */}
      <p className="league-result">
        {i === last
          ? `${winnerName ? tf('{name} の勝ち', { name: winnerName }) : t('引き分け')} (${reasonText(r.reason)})`
          : t('再生すると、最後に結果がわかります')}
      </p>
      <div className="league-board">
        <GameBoard
          board={frames[i]!.board}
          coolName={names[game.cool] ?? game.cool}
          hotName={names[game.hot] ?? game.hot}
          {...(me ? { me } : {})}
          // 最後のコマでだけ、負けた側に印を出す
          end={i === last ? { winner: r.winner, info: reasonText(r.reason) } : null}
        />
      </div>
      <div className="league-controls">
        <button className="btn" onClick={() => (setPlaying(false), setI(0))} aria-label={t('最初へ')}>
          ⏮
        </button>
        <button className="btn" onClick={() => (setPlaying(false), setI((v) => Math.max(0, v - 1)))} aria-label={t('1手もどる')}>
          ◀
        </button>
        <button className="btn btn--primary" onClick={() => (i >= last ? (setI(0), setPlaying(true)) : setPlaying((p) => !p))}>
          {playing ? t('止める') : t('再生')}
        </button>
        <button className="btn" onClick={() => (setPlaying(false), setI((v) => Math.min(last, v + 1)))} aria-label={t('1手すすむ')}>
          ▶
        </button>
        <div className="seg">
          {SPEEDS.map((s) => (
            <button key={s} className="seg__btn" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              ×{s}
            </button>
          ))}
        </div>
      </div>
      <input
        className="league-slider"
        type="range"
        min={0}
        max={last}
        value={i}
        onChange={(e) => (setPlaying(false), setI(Number(e.target.value)))}
        aria-label={t('手の位置')}
      />
      <p className="league-sub">{tf('{i} / {n} 手', { i, n: last })}</p>
      {logs !== null ? (
        <details className="league-logs">
          <summary>{t('自分のプログラムの出力 (print や エラー)')}</summary>
          <pre>{logs || t('(出力はありません)')}</pre>
        </details>
      ) : null}
    </section>
  );
}

export function PairView({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const [pair, setPair] = useState<PairDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .pair(id)
      .then((r) => setPair(r.pair))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  const mine = new Set(me.entries.map((e) => e.id));

  return (
    <div className="page">
      <header className="page__head league-head">
        <h1 className="page-title">{t('対戦の記録')}</h1>
        <LoginBadge me={me} />
        <Link to="/" className="btn">
          {t('マイページへ')}
        </Link>
      </header>
      <div className="page__scroll league-stack">
        {error ? <p className="notice">{t('記録が見つかりません (古い記録は消えます)。')}</p> : null}
        {pair ? (
          <>
            <p className="league-sub">
              {dateTime(pair.at)} — {tf('同じマップで、先手と後手を入れ替えて2試合しました。')}
            </p>
            {pair.games.map((g, idx) => {
              const ownLogs = mine.has(g.cool) ? pair.logs[g.cool]?.[idx] : mine.has(g.hot) ? pair.logs[g.hot]?.[idx] : undefined;
              return (
                <div key={idx}>
                  <h2 className="league-h2">{tf('{n}試合目', { n: idx + 1 })}</h2>
                  <Replay game={g} names={pair.names} mine={mine} logs={ownLogs ?? null} />
                </div>
              );
            })}
          </>
        ) : null}
      </div>
    </div>
  );
}
