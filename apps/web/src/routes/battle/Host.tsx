// 対戦の主催者画面 (旧版の /match)。ルームを確保し、COOL と HOT の席にプログラムを座らせて、対戦を始める。
// 席は「プログラムを読み込んで動かす」か「開放して、ほかの人(別の端末)に座ってもらう」のどちらか。
// CPU 対戦のときは、片方の席を CPU が埋める。

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Socket } from 'socket.io-client';
import { EVENTS } from '@blockly-chaser/protocol';
import { attachGameFeed, NetGameApi, ProgramRunner, type BoardUpdate, type GameResultEvent } from '@blockly-chaser/runtime';
import { GameBoard } from '../../components/GameBoard';
import { programFileToCode } from '../../blockly/headless';
import { fetchRoom, type RoomDetail } from '../../lib/api';
import { CPU_LEVELS } from '../../lib/rooms';
import { connectGameSocket } from '../../lib/socket';
import { loadSettings } from '../../lib/settings';
import { battleSound } from '../../lib/sound';
import './battle.css';
import { t } from '../../i18n';

type Side = 'cool' | 'hot';
type Phase = 'connecting' | 'ready' | 'playing' | 'finished' | 'failed';
const WAITING = t("接続待機中");
const other = (s: Side): Side => (s === 'cool' ? 'hot' : 'cool');
const WIN_IMAGE: Record<string, string> = { cool: '/images/coolwin.svg', hot: '/images/hotwin.svg', draw: '/images/draw.svg' };
const WIN_TEXT: Record<string, string> = { cool: t("COOL の勝ち！"), hot: t("HOT の勝ち！"), draw: t("引き分け") };

export function Host() {
  const [params] = useSearchParams();
  const [round, setRound] = useState(0);
  const room = params.get('room');
  const token = params.get('token');
  if (!room || !token) {
    return (
      <div className="page battle">
        <p>{t("対戦する部屋が指定されていません。")}</p>
        <Link className="btn" to="/battle">
          {t("戻る")}
        </Link>
      </div>
    );
  }
  return (
    <HostSession
      key={round}
      room={room}
      token={token}
      me={params.get('me') === 'hot' ? 'hot' : params.get('me') === 'cool' ? 'cool' : null}
      level={params.get('level') ? Number(params.get('level')) : null}
      onRematch={() => setRound((r) => r + 1)}
    />
  );
}

interface SessionProps {
  room: string;
  token: string;
  me: Side | null;
  level: number | null;
  onRematch: () => void;
}

function HostSession({ room, token, me, level, onRematch }: SessionProps) {
  const fullId = `${room}?${token}`;
  const [detail, setDetail] = useState<RoomDetail | null | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [key, setKey] = useState<string | null>(null);
  const [canStart, setCanStart] = useState(false);
  const [board, setBoard] = useState<BoardUpdate | null>(null);
  const [names, setNames] = useState<Record<Side, string>>({ cool: WAITING, hot: WAITING });
  const [result, setResult] = useState<GameResultEvent | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [released, setReleased] = useState<Record<Side, boolean>>({ cool: false, hot: false });
  const socketRef = useRef<Socket | null>(null);
  const keyRef = useRef<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchRoom(room).then((d) => !cancelled && setDetail(d));
    return () => {
      cancelled = true;
    };
  }, [room]);

  // ルームを確保し、盤面を見られるようにする
  useEffect(() => {
    if (detail === undefined) return;
    if (detail === null) {
      setFailure(t("存在しない部屋です"));
      setPhase('failed');
      return;
    }
    const socket = connectGameSocket();
    socketRef.current = socket;
    let poll: ReturnType<typeof setInterval> | undefined;
    const detach = attachGameFeed(socket, {
      joined: (j) => setNames({ cool: j.coolName, hot: j.hotName }),
      board: (b) => {
        clearInterval(poll);
        battleSound.ensure();
        setBoard(b);
        setPhase((p) => (p === 'finished' ? p : 'playing'));
      },
      result: (r) => {
        battleSound.finish();
        setResult(r);
        setPhase('finished');
        if (keyRef.current) socket.emit(EVENTS.MATCH_END, { room_id: fullId, key: keyRef.current });
      },
      error: (m) => setFailure(m),
    });
    const onInit = (m: { key?: string; error?: string }) => {
      if (m.error || !m.key) {
        setFailure(m.error ?? t("部屋を確保できませんでした"));
        setPhase('failed');
        return;
      }
      keyRef.current = m.key;
      setKey(m.key);
      setPhase('ready');
      poll = setInterval(() => socket.emit(EVENTS.MATCH_START_CHECK), 500);
    };
    const onCheck = (ok: boolean) => setCanStart(ok);
    socket.on(EVENTS.MATCH_INIT_REC, onInit);
    socket.on(EVENTS.MATCH_START_CHECK_REC, onCheck);

    socket.emit(EVENTS.LOOKER_JOIN, fullId);
    socket.emit(EVENTS.MATCH_INIT, {
      room_id: fullId,
      ...(me ? { player_chara: me } : {}),
      ...(level !== null ? { cpu_level: level } : {}),
    });

    return () => {
      clearInterval(poll);
      battleSound.stop();
      detach();
      socket.off(EVENTS.MATCH_INIT_REC, onInit);
      socket.off(EVENTS.MATCH_START_CHECK_REC, onCheck);
      socket.close();
      socketRef.current = null;
    };
  }, [detail, fullId, me, level]);

  const cpuSide: Side | null = detail?.cpu ? (me ? other(me) : detail.cpu.turn) : null;

  const start = () => {
    if (key) socketRef.current?.emit(EVENTS.MATCH_START, { room_id: fullId, key });
  };

  const release = useCallback(
    (side: Side) => {
      if (!key) return;
      socketRef.current?.emit(EVENTS.RELEASE, { key, room_id: fullId, chara: side });
      setReleased((r) => ({ ...r, [side]: true }));
    },
    [key, fullId],
  );

  const playingNow = phase === 'playing' || phase === 'finished';
  const levelLabel = CPU_LEVELS.find((l) => l.value === level)?.label;

  if (phase === 'failed') {
    return (
      <div className="page battle">
        <div className="notice" role="alert">
          {failure ?? t("対戦を始められませんでした")}
        </div>
        <Link className="btn" to="/battle">
          {t("戻る")}
        </Link>
      </div>
    );
  }

  return (
    <div className="page battle host">
      <header className="page__head battle__head">
        <h1 className="page-title">{detail?.name?.replace('room_onetime_', '') ?? t("対戦")}</h1>
        <span className="host__token">{t("合言葉:")} {token}</span>
        <button className="btn" onClick={() => void boardRef.current?.requestFullscreen?.()}>
          {t("⛶ 大きくする")}
        </button>
      </header>

      {failure && (
        <div className="notice" role="alert">
          {failure}
        </div>
      )}

      {/* 席は対戦中も残す (外すと、実行中のプログラムが止まってしまう)。対戦中は小さく並べる */}
      <div className="host__top scroll">
          <div className={playingNow ? 'slots slots--compact' : 'slots'}>
            {(['cool', 'hot'] as const).map((side) =>
              side === cpuSide ? (
                <section key={side} className={`slot slot--${side}`}>
                  <h2 className="slot__title">{side === 'cool' ? '🔵 COOL' : '🔴 HOT'}</h2>
                  <p className="slot__cpu">🤖 CPU{levelLabel ? `（${levelLabel}）` : ''}</p>
                </section>
              ) : (
                <PlayerSlot
                  key={side}
                  side={side}
                  fullId={fullId}
                  matchKey={key}
                  seatedName={names[side] !== WAITING && names[side] !== '' ? names[side] : null}
                  released={released[side]}
                  onRelease={() => release(side)}
                />
              ),
            )}
          </div>
          {!playingNow && (
            <div className="host__start">
              <button className="btn btn--primary btn--big" disabled={!canStart || phase !== 'ready'} onClick={start}>
                {canStart ? '▶ ゲームスタート' : t("2人そろうのを待っています…")}
              </button>
            </div>
          )}
      </div>

      <div ref={boardRef} className="host__board">
        <div className="host__board-main">
          <GameBoard board={board} coolName={names.cool} hotName={names.hot} me={me ?? undefined} end={phase === 'finished' ? result : null} />
        </div>
        {/* 結果の帯は出る前から場所を取っておく */}
        <div className={phase === 'finished' && result ? 'result-card' : 'result-card result-card--empty'} role="status">
          {phase === 'finished' && result && (
            <>
              <img src={WIN_IMAGE[result.winner]} alt={WIN_TEXT[result.winner]} />
              <strong>{WIN_TEXT[result.winner]}</strong>
              <span>{t(result.info)}</span>
              <div className="result-card__actions">
                <button className="btn btn--primary" onClick={onRematch}>
                  {t("もう一度")}
                </button>
                <Link className="btn" to="/battle">
                  {t("戻る")}
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface SlotProps {
  side: Side;
  fullId: string;
  matchKey: string | null;
  seatedName: string | null;
  released: boolean;
  onRelease: () => void;
}

/** 1つの席。プログラムのファイルを読み込んで動かす、または席を開放する */
function PlayerSlot({ side, fullId, matchKey, seatedName, released, onRelease }: SlotProps) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const runnerRef = useRef<ProgramRunner | null>(null);

  useEffect(() => () => runnerRef.current?.stop(), []);

  const stop = () => runnerRef.current?.stop();

  const runFile = async (file: File | undefined) => {
    if (!file || !matchKey) return;
    runnerRef.current?.stop();
    setMessage(null);
    let code: string;
    try {
      code = await programFileToCode(file, loadSettings().lang);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("プログラムを読み込めませんでした"));
      return;
    }
    setFileName(file.name);
    const socket = connectGameSocket();
    const api = new NetGameApi(socket, { error: (m) => setMessage(m) }, { match: { roomId: fullId, key: matchKey, chara: side } });
    const runner = new ProgramRunner(code, api, {
      print: (t) => {
        if (/Error/.test(t)) setMessage(t.replace(/^\s*<<\s*|\s*>>\s*$/g, ''));
      },
    });
    runnerRef.current = runner;
    setRunning(true);
    runner.start();
    void runner.finished.then(() => {
      api.dispose();
      socket.close();
      if (runnerRef.current === runner) runnerRef.current = null;
      setRunning(false);
    });
  };

  const status = released ? t("開放中（ほかの人を待っています）") : running ? t("実行中") : seatedName ? t("接続済み") : t("空いています");

  return (
    <section className={`slot slot--${side}${seatedName ? ' slot--seated' : ''}`}>
      <h2 className="slot__title">{side === 'cool' ? '🔵 COOL' : '🔴 HOT'}</h2>
      <p className="slot__status" role="status">
        {seatedName ? `${seatedName}（${status}）` : status}
      </p>
      {fileName && <p className="slot__file">📄 {fileName}</p>}
      {message && (
        <p className="slot__error" role="alert">
          {message}
        </p>
      )}
      <div className="slot__actions">
        {running ? (
          <button className="btn btn--danger" onClick={stop}>
            {t("■ 止める")}
          </button>
        ) : (
          <label className={`btn btn--primary${!matchKey || released || seatedName ? ' btn--disabled' : ''}`}>
            {t("📂 プログラムを選んで実行")}
            <input type="file" accept=".blch,.zip,.json,.xml" hidden disabled={!matchKey || released || !!seatedName} onChange={(e) => void runFile(e.target.files?.[0]).then(() => (e.target.value = ''))} />
          </label>
        )}
        <button className="btn" onClick={onRelease} disabled={!matchKey || released || running || !!seatedName}>
          {t("🔓 ほかの人に開ける")}
        </button>
      </div>
    </section>
  );
}
