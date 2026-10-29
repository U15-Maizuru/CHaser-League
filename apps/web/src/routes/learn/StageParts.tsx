// ステージ画面 (ブロック版・Python 版) で共通の、見出しの左側と「目標・数・ターン」の札。

import { REASON_TEXT } from '@blockly-chaser/engine';
import { goalText, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { t, tf } from '../../i18n';

/** 見出しの左側: 名前 (+ランダムの印) と、その下に説明 */
export function StageHeading({ stage }: { stage: StageDef }) {
  return (
    <div className="stagepage__heading">
      <div className="stagepage__titlerow">
        <h1 className="create__title">{stage.name}</h1>
        {stage.variant && (
          <span className="randombadge" title={t("遊ぶたびに場所が変わります")}>
            🎲 {t("ランダム配置")}
          </span>
        )}
      </div>
      <span className="stagepage__info">{t(stage.info)}</span>
    </div>
  );
}

interface FactsProps {
  stage: StageDef;
  /** 2列目のラベル (ブロック版は「ブロック」、Python 版は「行数」) */
  countLabel: string;
  count: number;
  /** 上限 (なければ null) */
  limit: number | null;
  over: boolean;
}

/** 目標・ブロック(行)の数・ターンを、ラベル (上) と値 (下) の3列にそろえる */
export function StageFacts({ stage, countLabel, count, limit, over }: FactsProps) {
  return (
    <dl className="stagefacts" aria-label={goalText(stage, tf).join('、')}>
      <div className="fact fact--goal">
        <dt>{t("目標")}</dt>
        <dd>{stage.mode === 'gethart' ? tf('🌻 {n}こ', { n: stage.goalItems }) : t("🧱 HOTにブロック")}</dd>
      </div>
      <div className={`fact fact--count${over ? ' fact--over' : ''}`} role="status">
        <dt>{countLabel}</dt>
        <dd>
          <b>{count}</b>
          {limit !== null && <span className="fact__max"> / {limit}</span>}
          {over && <span className="fact__warn">{t(" ！多すぎ")}</span>}
        </dd>
      </div>
      <div className="fact">
        <dt>{t("ターン")}</dt>
        <dd>
          <b>{stage.turns}</b>
        </dd>
      </div>
    </dl>
  );
}

/** ブロックを置いて HOT を埋めるステージをクリアしたときだけ、盤面に「埋めた」印を出す */
export function stageEnd(stage: StageDef, outcome: StageOutcome | null): { winner: 'cool'; info: string } | null {
  return outcome?.kind === 'clear' && stage.mode === 'puthot' ? { winner: 'cool', info: REASON_TEXT.attack } : null;
}
