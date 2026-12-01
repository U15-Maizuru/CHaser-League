// 申請: 確認待ちを承認する入口を、1 か所に。〈名前の申請〉本人が出したニックネーム。〈公開申請〉見知らぬ人が出した、招待コードの申請。
// 区切りの名前に、確認待ちの件数を出す。最初に開くのは、確認待ちのあるほう (どちらもなければ、名前の申請)。

import { useState, type ReactNode } from 'react';
import { Applications } from './Applications';
import { NameRequests } from './NameRequests';
import { api } from './api';
import { useLoad } from './ui';

type Kind = 'names' | 'public';

export function Requests({ onChanged }: { onChanged: () => void }): ReactNode {
  const status = useLoad(() => api.status(), 30_000);
  const [kind, setKind] = useState<Kind | null>(null);
  const names = status.data?.status.nameRequestCount ?? 0;
  const pub = status.data?.status.pendingCount ?? 0;
  // まだ選んでいなければ、確認待ちのあるほう
  const shown: Kind = kind ?? (names === 0 && pub > 0 ? 'public' : 'names');
  const changed = (): void => {
    void status.reload();
    onChanged();
  };
  return (
    <>
      <div className="seg" role="group" aria-label="種類">
        <button type="button" aria-pressed={shown === 'names'} onClick={() => setKind('names')}>
          名前の申請{names > 0 ? ` (${names})` : ''}
        </button>
        <button type="button" aria-pressed={shown === 'public'} onClick={() => setKind('public')}>
          公開申請{pub > 0 ? ` (${pub})` : ''}
        </button>
      </div>
      {shown === 'names' ? <NameRequests onChanged={changed} /> : <Applications onChanged={changed} />}
    </>
  );
}
