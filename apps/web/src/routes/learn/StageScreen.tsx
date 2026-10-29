// ステージ画面 (ブロック版・Python 版) で共通の、画面の枠: 見出しと操作・お知らせ・エディタ・札と盤面と出力・結果

import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router';
import type { StageDef } from '@blockly-chaser/tutorial';
import { GameBoard } from '../../components/GameBoard';
import { t } from '../../i18n';
import { StageResult } from './StageResult';
import { StageHeading, stageEnd } from './StageParts';
import type { StagePlay } from './useStagePlay';

export function StageScreen({
  stage,
  play,
  canRun,
  runLabel,
  onRun,
  files,
  editor,
  editorRef,
  facts,
  overTitle,
}: {
  stage: StageDef;
  play: StagePlay;
  /** 実行を押せるか (エディタや Python の準備ができたか) */
  canRun: boolean;
  /** 実行のボタンの文字 (準備中は、そのことを出す) */
  runLabel: string;
  onRun: () => void;
  /** 保存・開く・クリアしたときのプログラム (少し離して控えめに置く) */
  files: ReactNode;
  /** エディタ (ブロック版は、editorRef の要素に Blockly が入るので、なし) */
  editor?: ReactNode;
  editorRef?: Ref<HTMLDivElement>;
  /** 目標・数・ターンの札 */
  facts: ReactNode;
  /** 目標を超えてクリアしたときの見出し */
  overTitle: string;
}) {
  const { board, pop, popKey, outcome, overLimit, running, notice, output, outputRef, stop, reset } = play;
  return (
    <div className="page create stagepage">
      <header className="page__head create__bar">
        <Link className="btn" to="/learn" aria-label={t("ステージ一覧へ戻る")}>
          {t("← 一覧")}
        </Link>
        <StageHeading stage={stage} />
        {/* 右: よく使う操作 (実行・最初から) を目立たせ、保存や読み込みは少し離して控えめに */}
        <div className="create__actions">
          <div className="create__main">
            {running ? (
              <button className="btn btn--danger btn--big" onClick={stop}>
                {t("■ 止める")}
              </button>
            ) : (
              <button className="btn btn--primary btn--big" onClick={onRun} disabled={!canRun || outcome !== null}>
                {runLabel}
              </button>
            )}
            <button className="btn btn--big" onClick={reset}>
              {t("↺ 最初から")}
            </button>
          </div>
          <div className="create__sub">{files}</div>
        </div>
      </header>

      {notice && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}

      <div className="page__split create__body">
        {editor ? <div className="create__editor create__editor--code">{editor}</div> : <div className="create__editor" ref={editorRef} />}
        <aside className="create__side">
          {/* 目標・数・ターンを、ラベル (上) と値 (下) の3列にそろえる。折り返さず、盤面の上に低く置く */}
          {facts}
          <div className="create__board">
            <GameBoard pop={pop} popKey={popKey} board={board} coolName="あなた" hotName={stage.cpu || stage.mode === 'puthot' ? 'HOT' : ''} me="cool" end={stageEnd(stage, outcome)} />
          </div>
          <pre className="console" ref={outputRef} aria-label={t("プログラムの出力")} aria-live="polite">
            {output}
          </pre>
        </aside>
      </div>

      {outcome && !running && <StageResult stage={stage} outcome={outcome} overLimit={overLimit} overTitle={overTitle} onRetry={reset} />}
    </div>
  );
}
