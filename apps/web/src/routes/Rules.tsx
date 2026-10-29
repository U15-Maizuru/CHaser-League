// ルールのページ (/rules)。CHaser のゲームのルールだけを、独立したページで出す。
// ホーム・学ぶ・作るからリンクし、リーグの「あそびかた」からもリンクされる (リーグが Blockly CHaser を見る向きだけ)。

import { RulesContent } from '../components/RulesContent';
import { t } from '../i18n';

export function Rules() {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{t('ルール')}</h1>
        <span className="rules-lead">{t('COOL と HOT、2 人のプログラムが交代で動いて、アイテムを取り合うゲームです')}</span>
      </header>
      <div className="page__scroll">
        <div className="rules-page">
          <RulesContent />
        </div>
      </div>
    </div>
  );
}
