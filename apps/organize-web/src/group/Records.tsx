// 掲示用の順位表と、対戦の記録の再生

import { Suspense, lazy, useState, type ReactNode } from 'react';
import { api, type OrganizerGroupView, type RankingView } from '../api';
import { ErrorBox, useAction } from '../ui';

export function Ranking({ group }: { group: OrganizerGroupView }): ReactNode {
  const [data, setData] = useState<RankingView | null>(null);
  const { busy, error, run } = useAction();
  return (
    <section className="card">
      <h2>掲示用の順位表</h2>
      <p className="muted small">講座の参加者が見るのと同じ順位表です (順位表にのせていない人は出ません)。</p>
      <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => setData(await api.ranking(group.id)))}>
        {data ? '読み直す' : '見る'}
      </button>
      <ErrorBox message={error} />
      {data ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>順位</th>
                <th>名前</th>
                <th>レーティング</th>
                <th>試合</th>
              </tr>
            </thead>
            <tbody>
              {data.ranked.map((r) => (
                <tr key={r.id}>
                  <td>{r.rank}</td>
                  <td>{r.name}</td>
                  <td>{Math.round(r.rating)}</td>
                  <td>{r.games}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.ranked.length === 0 ? <p className="muted">順位がついた人はいません。</p> : null}
          <button type="button" className="btn small" onClick={() => window.print()}>
            印刷
          </button>
        </>
      ) : null}
    </section>
  );
}

/** 対戦の記録の再生は、開いたときに読み込む (盤面の部品が重いので、最初の画面を軽くする) */
const Replays = lazy(() => import('../Replays'));

export function ReplaySection({ group }: { group: OrganizerGroupView }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <section className="card">
      <h2>対戦の記録</h2>
      <p className="muted small">講座の参加者が出た、最近の対戦を再生します (盤面だけ。プログラムの出力は出ません)。</p>
      {open ? (
        <Suspense fallback={<p className="muted">読み込んでいます…</p>}>
          <Replays group={group.id} />
        </Suspense>
      ) : (
        <button type="button" className="btn small" onClick={() => setOpen(true)}>
          見る
        </button>
      )}
    </section>
  );
}
