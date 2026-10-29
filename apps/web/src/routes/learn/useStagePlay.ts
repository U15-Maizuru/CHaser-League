// ステージ画面 (ブロック版・Python 版) で共通の、盤面・実行・結果の状態。
// プログラムの動かし方 (ブロックか Python か) と、クリアしたときの記録だけが、版ごとに違う

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState } from '@blockly-chaser/engine';
import { boardOf, type BoardUpdate } from '@blockly-chaser/runtime';
import { instantiateStage, spawnedNow, TutorialGame, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { useConsoleOutput } from '../../lib/useConsoleOutput';
import { playClear } from '../../lib/sound';

/** 動かすプログラム (ブロック版の ProgramRunner・Python 版の PythonProgram) */
export interface StageProgram {
  start(): void;
  stop(): void;
  readonly finished: Promise<unknown>;
}

export function useStagePlay(stage: StageDef) {
  const [initial, setInitial] = useState<GameState>(() => instantiateStage(stage));
  const [board, setBoard] = useState<BoardUpdate>(() => boardOf(initial));
  // ランダムに配置が決まるステージで、今回決まった場所を「ポン」と見せる (やり直すたびに番号を進めて、もう一度弾ませる)
  const [popKey, setPopKey] = useState(0);
  const pop = useMemo(() => spawnedNow(stage, initial), [stage, initial]);
  const [outcome, setOutcome] = useState<StageOutcome | null>(null);
  /** クリアしたが、目標 (ブロックの数・行数) を超えていた */
  const [overLimit, setOverLimit] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const programRef = useRef<StageProgram | null>(null);
  const { output, outputRef, print, begin, clear } = useConsoleOutput();

  useEffect(() => () => programRef.current?.stop(), []);

  const stop = useCallback(() => programRef.current?.stop(), []);

  /** 最初から (配置がランダムなステージは、配置も決め直す) */
  const reset = useCallback(() => {
    programRef.current?.stop();
    const next = instantiateStage(stage);
    setInitial(next);
    setPopKey((k) => k + 1);
    setBoard(boardOf(next));
    setOutcome(null);
    clear();
    setNotice(null);
  }, [stage, clear]);

  /**
   * 実行する。create: 盤面のゲームを受け取って、プログラムを作る。
   * onClear: クリアしたとき (記録を残す)。目標を超えていたら true を返す。動いている途中なら、何もしない
   */
  const launch = useCallback(
    (create: (game: TutorialGame) => StageProgram, onClear: () => boolean) => {
      if (programRef.current) return;
      begin();
      setOutcome(null);
      setNotice(null);
      const game = new TutorialGame({
        stage,
        state: initial,
        events: {
          board: (b) => setBoard(b),
          outcome: (o) => {
            setOutcome(o);
            if (o.kind === 'clear') {
              playClear();
              setOverLimit(onClear());
            }
          },
        },
      });
      game.start();
      const program = create(game);
      programRef.current = program;
      setRunning(true);
      program.start();
      void program.finished.then(() => {
        if (programRef.current === program) programRef.current = null;
        setRunning(false);
      });
    },
    [stage, initial, begin],
  );

  return { board, pop, popKey, outcome, overLimit, running, notice, setNotice, output, outputRef, print, stop, reset, launch };
}

export type StagePlay = ReturnType<typeof useStagePlay>;
