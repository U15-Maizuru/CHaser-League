// 参加カード (印刷の画面で出し、ファイルにはしない)

import type { ReactNode } from 'react';
import { expiryText } from '../logic';
import type { Card } from './card';

export function PrintCards({ group, cards }: { group: string; cards: Card[] }): ReactNode {
  const url = `${location.origin}/league`;
  return (
    <div className="print-area">
      {cards.map((c) => (
        <div key={c.serial} className="print-card">
          <p className="print-card__title">CHaser リーグ 参加カード ({group})</p>
          <p className="print-card__name">{c.nickname}</p>
          <p className="print-card__code">{c.code}</p>
          <p className="print-card__small">
            {url} を開いて、参加コードを入れてください。期限: {expiryText(c.expiresAt)}
          </p>
          <p className="print-card__small">参加コードは、ほかの人に見せないでください。</p>
        </div>
      ))}
    </div>
  );
}
