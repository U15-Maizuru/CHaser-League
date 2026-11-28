// 確認待ち: 運営の人が確かめるものを、1 か所に。〈許可待ち〉強い警告で試合を止めた人・運営の人が許可を取り消した人。〈名前の申請〉本人が出したニックネーム。
// 区切りの名前に、件数を出す。最初に開くのは、件数のあるほう (どちらもなければ、許可待ち)。

import { useState, type ReactNode } from 'react';
import { NameRequests } from './NameRequests';
import { Reviews } from './Reviews';
import { api } from './api';
import { useLoad } from './ui';

type Kind = 'reviews' | 'names';

export function Requests({ onChanged }: { onChanged: () => void }): ReactNode {
  const status = useLoad(() => api.status(), 30_000);
  const [kind, setKind] = useState<Kind | null>(null);
  const names = status.data?.status.nameRequestCount ?? 0;
  const reviews = status.data?.status.reviewCount ?? 0;
  // まだ選んでいなければ、件数のあるほう
  const shown: Kind = kind ?? (reviews === 0 && names > 0 ? 'names' : 'reviews');
  const changed = (): void => {
    void status.reload();
    onChanged();
  };
  return (
    <>
      <div className="seg" role="group" aria-label="種類">
        <button type="button" aria-pressed={shown === 'reviews'} onClick={() => setKind('reviews')}>
          対戦の許可待ち{reviews > 0 ? ` (${reviews})` : ''}
        </button>
        <button type="button" aria-pressed={shown === 'names'} onClick={() => setKind('names')}>
          名前の申請{names > 0 ? ` (${names})` : ''}
        </button>
      </div>
      {shown === 'names' ? <NameRequests onChanged={changed} /> : <Reviews onChanged={changed} />}
    </>
  );
}
