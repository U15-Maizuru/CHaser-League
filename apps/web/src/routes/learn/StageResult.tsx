// ステージを動かした結果 (クリア / 失敗) を盤面の上に重ねて出す。ブロック版と Python 版で共有する。

import { Link } from 'react-router';
import { FAIL_TEXT, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { nextStage } from '../../tutorial/data';
import { t } from '../../i18n';

interface Props {
  stage: StageDef;
  outcome: StageOutcome;
  /** 目標の数 (ブロック数 / 行数) を超えてクリアしたか */
  overLimit: boolean;
  /** 超えたときに出す言葉 (例: 'ブロック数オーバー！') */
  overTitle: string;
  onRetry(): void;
}

export function StageResult({ stage, outcome, overLimit, overTitle, onRetry }: Props) {
  const next = nextStage(stage.id);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={t("結果")}>
      <div className="overlay__card">
        {outcome.kind === 'clear' ? (
          <>
            {!overLimit && <img src="/images/stageclear.svg" alt={t('ステージクリア')} className="overlay__img" />}
            <h2>{overLimit ? overTitle : t('ステージクリア！')}</h2>
            <p>
              {overLimit
                ? t("次は目標でのクリアを目指してみよう！")
                : stage.variant
                  ? t("違う配置でも試してみよう！")
                  : t("他のステージにもチャレンジしてみよう！")}
            </p>
          </>
        ) : (
          <>
            <h2>{t("うまくいかなかった…")}</h2>
            <p>{t(FAIL_TEXT[outcome.reason])}</p>
          </>
        )}
        <div className="overlay__actions">
          <button className="btn btn--primary" onClick={onRetry}>
            {outcome.kind === 'clear' ? t("もう一度") : t("再挑戦")}
          </button>
          {outcome.kind === 'clear' && !overLimit && next && (
            <Link className="btn" to={`/learn/${next.id}`}>
              {t("次のステージ →")}
            </Link>
          )}
          <Link className="btn" to="/learn">
            {t("ステージ一覧")}
          </Link>
        </div>
      </div>
    </div>
  );
}
