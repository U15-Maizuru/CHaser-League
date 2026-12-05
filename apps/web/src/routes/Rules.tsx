// ルールのページ (/rules)。CHaser のゲームのルールだけを、独立したページで出す。
// ホーム・学ぶ・作るからリンクし、リーグの「あそびかた」からもリンクされる (リーグが Blockly CHaser を見る向きだけ)。

import { RulesContent } from '../components/RulesContent';
import { t } from '../i18n';

export function Rules() {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{t('ルール')}</h1>
      </header>
      <div className="page__scroll">
        <div className="card rules-page">
          <RulesContent />
        </div>
      </div>
    </div>
  );
}
