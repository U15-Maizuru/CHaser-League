// 観戦画面 (旧版の /watching)。部屋に入らず、盤面と結果だけを見る。
import { battleSound } from '../../lib/sound';

import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EVENTS } from '@blockly-chaser/protocol';
import { attachGameFeed, type BoardUpdate, type GameResultEvent } from '@blockly-chaser/runtime';
import { GameBoard } from '../../components/GameBoard';
import { fetchRoom } from '../../lib/api';
import { connectGameSocket } from '../../lib/socket';
import './battle.css';
import { t } from '../../i18n';

const WIN_IMAGE: Record<string, string> = { cool: '/images/coolwin.svg', hot: '/images/hotwin.svg', draw: '/images/draw.svg' };
const WIN_TEXT: Record<string, string> = { cool: t("COOL の勝ち！"), hot: t("HOT の勝ち！"), draw: t("引き分け") };

export function Watch() {
  const [params] = useSearchParams();
  const room = params.get('room');
  const token = params.get('token') ?? 'no_token';
  const [title, setTitle] = useState(t("観戦"));
  const [board, setBoard] = useState<BoardUpdate | null>(null);
  const [names, setNames] = useState({ cool: 'COOL', hot: 'HOT' });
  const [result, setResult] = useState<GameResultEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!room) return;
    let cancelled = false;
    void fetchRoom(room).then((d) => {
      if (cancelled) return;
      if (d) setTitle(d.name.replace('room_onetime_', ''));
      else setError(t("存在しない部屋です"));
    });
    const socket = connectGameSocket();
    const detach = attachGameFeed(socket, {
      joined: (j) => setNames({ cool: j.coolName, hot: j.hotName }),
      board: (b, isNew) => {
        battleSound.ensure();
        setBoard(b);
        if (isNew) setResult(null);
      },
      result: (r) => {
        battleSound.finish();
        setResult(r);
      },
      error: (m) => setError(m),
    });
    socket.emit(EVENTS.LOOKER_JOIN, `${room}?${token}`);
    return () => {
      cancelled = true;
      battleSound.stop();
      detach();
      socket.close();
    };
  }, [room, token]);

  if (!room) {
    return (
      <div className="page battle">
        <p>{t("観戦する部屋が指定されていません。")}</p>
        <Link className="btn" to="/battle">
          {t("戻る")}
        </Link>
      </div>
    );
  }

  return (
    <div className="page battle host">
      <header className="page__head battle__head">
        <h1 className="page-title">👀 {title}</h1>
        <Link className="btn" to="/battle">
          {t("戻る")}
        </Link>
        <button className="btn" onClick={() => void boardRef.current?.requestFullscreen?.()}>
          {t("⛶ 大きくする")}
        </button>
      </header>
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <div ref={boardRef} className="host__board">
        <div className="host__board-main">
          <GameBoard board={board} coolName={names.cool} hotName={names.hot} end={result} />
        </div>
        {/* 結果の帯は出る前から場所を取っておく */}
        <div className={result ? 'result-card' : 'result-card result-card--empty'} role="status">
          {result && (
            <>
              <img src={WIN_IMAGE[result.winner]} alt={WIN_TEXT[result.winner]} />
              <strong>{WIN_TEXT[result.winner]}</strong>
              <span>{t(result.info)}</span>
            </>
          )}
        </div>
      </div>
      {!board && <p className="battle__hint">{t("対戦が始まるのを待っています…")}</p>}
    </div>
  );
}
