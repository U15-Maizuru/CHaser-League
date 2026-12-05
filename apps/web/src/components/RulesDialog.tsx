// 「作る」の画面から開く、ルールのダイアログ。ページを移ると作りかけの画面が閉じるので、その場で重ねて出す。

import { Modal } from './Modal';
import { RulesContent } from './RulesContent';
import { t } from '../i18n';

export function RulesDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title={t('ルール')} onClose={onClose}>
      {/* ダイアログの本文は高さが決まっているので、ルールはその中でスクロールさせる */}
      <div className="rules-dialog">
        <RulesContent />
      </div>
    </Modal>
  );
}
