// つくる (Python)。Python でプログラムを書き、ひとりで練習するか、サーバーで対戦する。
// 書き方は pyCHaser と同じ (main(port, name, host) と while True:)。
import { battleSound } from '../lib/sound';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { editorMapFromFile, editorMapFromLegacy, gameStateFromEditorMap, isLegacyMapJson, randomEditorMap, type GameState } from '@blockly-chaser/engine';
import { pickCpuSpec } from '@blockly-chaser/cpu';
import { LocalGame, NetGameApi, PythonProgram, type BoardUpdate, type GameApi, type GameResultEvent } from '@blockly-chaser/runtime';
import { toLegacyMap } from '@blockly-chaser/engine';
import { GameBoard } from '../components/GameBoard';
import { ModeTabs } from '../components/ModeTabs';
import { downloadBlob } from '../blockly/files';
import { fetchRooms, type RoomSummary } from '../lib/api';
import { CPU_LEVELS, DEFAULT_CPU_LEVEL, groupRooms, normalizeToken, type MapEntry } from '../lib/rooms';
import { connectGameSocket } from '../lib/socket';
import { PYTHON_CODE_KEY } from '../lib/pythonCode';
import { getPythonHost, pythonSources, setPythonConsole, warmUpPython } from '../python/host';
import { PythonEditor } from '../python/PythonEditor';
import { RulesDialog } from '../components/RulesDialog';
import './Create.css';
import './CreatePython.css';
import { PixelIcon } from '../components/PixelIcon';
import { t, tf } from '../i18n';

// 「リーグにエントリー」は、リーグに組み込んだビルド (VITE_LEAGUE_URL あり) だけ (ブロックの「作る」と同じ。routes/Create.tsx)。
// 条件をここに直接書くので、ないビルド (デスクトップ版・単体) では、この行ごと取り除かれ、ダイアログの部品も、通信の部品も、入らない
const LeagueSubmitDialog = import.meta.env.VITE_LEAGUE_URL ? lazy(() => import('../components/LeagueSubmitDialog')) : null;

const CODE_KEY = PYTHON_CODE_KEY;

const TEMPLATE = `import argparse
from lib.pyCHaser import *  # lib/pyCHaser.py

player = None
map_info = []

def main(port, name, host):
    global player, map_info

    # サーバーと接続
    player = Client(port=port, name=name, host=host)

    while True:
        # 準備完了 & 周辺探査
        map_info = player.get_ready()
        # ブロックがなければ上へ、あれば右へ
        if map_info[Up] != Block:
            player.walk(Up)
        else:
            player.walk(Right)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("-p", "--port", default=2009)
    parser.add_argument("-n", "--name", default="player")
    parser.add_argument("-i", "--host", default="localhost")
    args = parser.parse_args()
    main(port=args.port, name=args.name, host=args.host)
`;

function readCode(): string {
  try {
    return localStorage.getItem(CODE_KEY) ?? TEMPLATE;
  } catch {
    return TEMPLATE;
  }
}

const RESULT_TEXT: Record<string, string> = { cool: t("COOL の勝ち"), hot: t("HOT の勝ち"), draw: t("引き分け") };

type Where = 'local' | 'online';

const boardOf = (s: GameState): BoardUpdate => ({
  mapData: toLegacyMap(s),
  coolScore: s.players.cool.score,
  hotScore: s.players.hot.score,
  turnsLeft: s.turnsLeft,
});

export function CreatePython() {
  // コードを外から差し替えたとき (ファイルを開く等) は版番号を進めて、エディタに知らせる
  const [revision, setRevision] = useState(0);
  const [code, setCodeState] = useState(readCode);
  const setCode = setCodeState;
  const replaceCode = (next: string): void => {
    setCodeState(next);
    setRevision((r) => r + 1);
  };
  const [where, setWhere] = useState<Where>('local');
  const [level, setLevel] = useState(DEFAULT_CPU_LEVEL);
  const [customMap, setCustomMap] = useState<{ name: string; state: () => GameState | null } | null>(null);
  const [rooms, setRooms] = useState<MapEntry[]>([]);
  const [roomId, setRoomId] = useState('');
  const [online, setOnline] = useState<'cpu' | 'vs'>('cpu');
  const [token, setToken] = useState('');
  const [playerName, setPlayerName] = useState('player');
  const [board, setBoard] = useState<BoardUpdate | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [leagueOpen, setLeagueOpen] = useState(false);
  const [names, setNames] = useState({ cool: 'COOL', hot: 'HOT' });
  const [result, setResult] = useState<GameResultEvent | null>(null);
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [pyReady, setPyReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const programRef = useRef<PythonProgram | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);

  // Python の準備 (読み込みに数秒かかる) を、ページを開いたときから始めておく
  useEffect(() => {
    warmUpPython();
    let alive = true;
    getPythonHost().ready.then(
      () => alive && setPyReady(true),
      () => alive && setNotice(t("Python を読み込めませんでした。ページを開き直してください。")),
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    fetchRooms()
      .then((list: RoomSummary[]) => {
        const g = groupRooms(list);
        const entries = [...g.presets, ...g.uploads];
        setRooms(entries);
        setRoomId((cur) => cur || entries[0]?.room.id || '');
      })
      .catch(() => undefined); // サーバーがなくても、ひとりでの練習はできる
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CODE_KEY, code);
    } catch {
      /* 保存できなくても動作は続ける */
    }
  }, [code]);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  useEffect(
    () => () => {
      programRef.current?.stop();
      battleSound.stop();
      setPythonConsole(null);
    },
    [],
  );

  const print = useCallback((text: string) => setOutput((o) => o + (o ? '\n' : '') + text.replace(/^\n+/, '')), []);

  const entry = useMemo(() => rooms.find((e) => e.room.id === roomId) ?? null, [rooms, roomId]);

  const run = useCallback(() => {
    if (programRef.current) return;
    setOutput('Program output:\n=================');
    setResult(null);
    setBoard(null);
    setNotice(null);
    battleSound.stop();
    setPythonConsole(print);

    const events = {
      joined: (j: { coolName: string; hotName: string }) => setNames({ cool: j.coolName, hot: j.hotName }),
      board: (b: BoardUpdate) => {
        battleSound.ensure();
        setBoard(b);
      },
      result: (r: GameResultEvent) => {
        battleSound.finish();
        setResult(r);
      },
      error: (m: string) => setNotice(m),
    };

    let api: GameApi;
    let join: { roomId: string; name: string } | undefined;
    let cleanup = (): void => {};

    if (where === 'local') {
      const map = customMap?.state() ?? gameStateFromEditorMap(randomEditorMap({ width: 15, height: 17, turns: 100 }));
      if (!map) return setNotice(t("マップにプレイヤーを置く場所がありません"));
      setNames({ cool: 'あなた', hot: 'CPU' });
      const game = new LocalGame({ state: map, opponent: pickCpuSpec(level), events });
      game.start();
      api = game;
    } else {
      if (!entry) return setNotice(t("部屋を選んでください"));
      const target = online === 'vs' ? (entry.vsId ?? entry.room.id) : (entry.cpuId ?? entry.room.id);
      const socket = connectGameSocket();
      socketRef.current = socket;
      const net = new NetGameApi(socket, events);
      api = net;
      join = { roomId: `${target}?${normalizeToken(token)}`, name: playerName.trim() || 'player' };
      cleanup = () => {
        net.dispose();
        socket.close();
        socketRef.current = null;
      };
    }

    const program = new PythonProgram({
      code,
      mode: 'net',
      api,
      host: getPythonHost(),
      sources: pythonSources('net'),
      print,
      ...(join ? { join } : {}),
    });
    programRef.current = program;
    setRunning(true);
    program.start();
    void program.finished.then(() => {
      battleSound.quiet();
      cleanup();
      programRef.current = null;
      setRunning(false);
    });
  }, [where, level, customMap, entry, online, token, playerName, code, print]);

  const loadMap = async (file: File | undefined) => {
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const editor = json?.map && typeof json.map === 'object' ? editorMapFromFile(json.map) : isLegacyMapJson(json) ? editorMapFromLegacy(json) : null;
      if (!editor) return setNotice(t("マップのデータが見つかりませんでした"));
      setCustomMap({ name: typeof json.name === 'string' ? json.name : file.name, state: () => gameStateFromEditorMap(editor) });
      setNotice(null);
    } catch {
      setNotice(t("マップを読み込めませんでした"));
    }
  };

  const loadCode = async (file: File | undefined) => {
    if (!file) return;
    replaceCode(await file.text());
  };

  return (
    <div className="page create pycreate">
      <header className="page__head create__bar">
        <h1 className="create__title">{t("作る")}</h1>
        <ModeTabs mode="python" disabled={running} />
        {/* 実行を目立たせ、保存や読み込みなどは少し離して控えめに */}
        <div className="create__actions">
          <div className="create__main">
            {running ? (
              <button className="btn btn--danger btn--big" onClick={() => programRef.current?.stop()}>
                {t("■ 止める")}
              </button>
            ) : (
              <button className="btn btn--primary btn--big" onClick={run} disabled={!pyReady}>
                {pyReady ? t("▶ 実行") : t("Python を準備中…")}
              </button>
            )}
          </div>
          <div className="create__sub">
            <button className="btn" onClick={() => downloadBlob(code, 'player.py', 'text/x-python')}>
              {t("保存")}
            </button>
            <label className="btn">
              {t("開く")}
              <input type="file" accept=".py,text/x-python,text/plain" hidden onChange={(e) => void loadCode(e.target.files?.[0]).then(() => (e.target.value = ''))} />
            </label>
            <button
              className="btn"
              disabled={running}
              onClick={() => {
                if (window.confirm(t("コードを最初のひな形に戻しますか？"))) replaceCode(TEMPLATE);
              }}
            >
              {t("ひな形に戻す")}
            </button>
            {/* ページを移ると書きかけの画面が閉じるので、ルールはダイアログで重ねて出す */}
            <button className="btn" onClick={() => setRulesOpen(true)}>
              <PixelIcon name="rules" size={20} />
              {t('ルール')}
            </button>
            {LeagueSubmitDialog && (
              <button className="btn" onClick={() => setLeagueOpen(true)} disabled={running}>
                {t('リーグにエントリー')}
              </button>
            )}
          </div>
        </div>
      </header>
      {rulesOpen && <RulesDialog onClose={() => setRulesOpen(false)} />}

      {LeagueSubmitDialog && leagueOpen && (
        <Suspense fallback={null}>
          <LeagueSubmitDialog python={code} onClose={() => setLeagueOpen(false)} />
        </Suspense>
      )}

      {notice && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}

      <div className="page__split create__body">
        <div className="create__editor create__editor--code">
          <PythonEditor value={code} onChange={setCode} revision={revision} readOnly={running} />
        </div>

        <aside className="create__side">
          <details className="card pycreate__setup" open={!running ? undefined : false}>
            <summary className="pycreate__summary">
              {t("⚙ 設定:")} {where === 'local' ? tf('ひとりで練習（CPU {level}）', { level: CPU_LEVELS.find((l) => l.value === level)?.label ?? '' }) : tf('サーバーで対戦（{room}）', { room: entry?.room.name ?? t('部屋 未設定') })}
            </summary>
            <div className="seg" role="tablist" aria-label={t("遊ぶ場所")}>
              <button className="seg__btn" role="tab" aria-selected={where === 'local'} onClick={() => setWhere('local')} disabled={running}>
                {t("ひとりで練習")}
              </button>
              <button className="seg__btn" role="tab" aria-selected={where === 'online'} onClick={() => setWhere('online')} disabled={running}>
                {t("サーバーで対戦")}
              </button>
            </div>

            {where === 'local' ? (
              <>
                <label className="pycreate__field">
                  {t("CPUの強さ")}
                  <select className="select" value={level} onChange={(e) => setLevel(Number(e.target.value))} disabled={running}>
                    {CPU_LEVELS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="pycreate__row">
                  <span>{t('マップ:')} {customMap ? customMap.name : t('ランダム')}</span>
                  <label className="btn">
                    {t("マップを読み込む")}
                    <input type="file" accept=".json" hidden onChange={(e) => void loadMap(e.target.files?.[0]).then(() => (e.target.value = ''))} />
                  </label>
                  {customMap && (
                    <button className="btn" onClick={() => setCustomMap(null)} disabled={running}>
                      {t("ランダムに戻す")}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <label className="pycreate__field">
                  {t("部屋")}
                  <select className="select" value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={running || rooms.length === 0}>
                    {rooms.length === 0 && <option value="">{t("（サーバーにつながっていません）")}</option>}
                    {rooms.map(({ room }) => (
                      <option key={room.id} value={room.id}>
                        {room.name}
                      </option>
                    ))}
                  </select>
                </label>
                {entry?.cpuId && entry?.vsId && (
                  <div className="seg" role="tablist" aria-label={t("対戦の種類")}>
                    <button className="seg__btn" role="tab" aria-selected={online === 'cpu'} onClick={() => setOnline('cpu')} disabled={running}>
                      CPU
                    </button>
                    <button className="seg__btn" role="tab" aria-selected={online === 'vs'} onClick={() => setOnline('vs')} disabled={running}>
                      ユーザー
                    </button>
                  </div>
                )}
                <label className="pycreate__field">
                  {t("合言葉")}
                  <input className="input" value={token} onChange={(e) => setToken(e.target.value.replace(/[^\x21-\x7E]/g, ''))} placeholder={t("（なくてもOK）")} disabled={running} />
                </label>
                <label className="pycreate__field">
                  {t("プレイヤーの名前")}
                  <input className="input" value={playerName} onChange={(e) => setPlayerName(e.target.value)} maxLength={32} disabled={running} />
                </label>
              </>
            )}
          </details>

          <div className="create__board">

            <GameBoard board={board} coolName={names.cool} hotName={names.hot} me="cool" end={result} />

          </div>
          {result && (
            <div className={`result result--${result.winner}`} role="status">
              <strong>{RESULT_TEXT[result.winner] ?? result.winner}</strong>
              <span>{t(result.info)}</span>
            </div>
          )}
          <pre className="console" ref={outputRef} aria-label={t("プログラムの出力")} aria-live="polite">
            {output}
          </pre>
        </aside>
      </div>
    </div>
  );
}
