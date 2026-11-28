// ランキング: 順位表 (参加者どうしに見せるものと同じ。ニックネームが出る)・試合が足りない人 (暫定)・組み込みの AI。

import type { ReactNode } from 'react';
import { api, type RankingView } from './api';
import { ErrorBox, Loading, useLoad } from './ui';

type Row = RankingView['ranked'][number];

function Rows({ rows, ranked }: { rows: Row[]; ranked: boolean }): ReactNode {
  return (
    <ul className="list">
      {rows.map((r) => (
        <li key={r.id}>
          <div className="item">
            {ranked ? <span className="rank num">{r.rank}</span> : null}
            <span className="grow">
              <span className="name">{r.name}</span>
              <br />
              <span className="muted small num">
                {r.wins} 勝 {r.draws} 分 {r.losses} 敗 ・ {r.games} 試合
              </span>
            </span>
            <span className="num" style={{ fontWeight: 700 }}>
              {Math.round(r.rating)}
              <span className="muted small"> ±{Math.round(r.rd)}</span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Ranking(): ReactNode {
  const load = useLoad(() => api.ranking(), 60_000);
  if (!load.data) return load.error ? <ErrorBox message={load.error} /> : <Loading />;
  const r = load.data;
  return (
    <>
      <ErrorBox message={load.error} />
      <section className="card" style={{ padding: '4px 12px' }}>
        <h2 style={{ marginTop: 10 }}>順位 ({r.ranked.length} 人)</h2>
        {r.ranked.length === 0 ? <p className="muted">まだ、順位のつく人がいません</p> : <Rows rows={r.ranked} ranked />}
      </section>
      {r.provisional.length > 0 ? (
        <section className="card" style={{ padding: '4px 12px' }}>
          <h2 style={{ marginTop: 10 }}>暫定 (試合が足りない人 {r.provisional.length} 人)</h2>
          <Rows rows={r.provisional} ranked={false} />
        </section>
      ) : null}
      {r.anchors.length > 0 ? (
        <section className="card" style={{ padding: '4px 12px' }}>
          <h2 style={{ marginTop: 10 }}>組み込みの AI (強さの目安)</h2>
          <ul className="list">
            {r.anchors.map((a) => (
              <li key={a.id}>
                <div className="item">
                  <span className="grow">
                    <span className="name">{a.name}</span>
                    <br />
                    <span className="muted small">
                      段階 {a.level} ・ {a.style}
                    </span>
                  </span>
                  <span className="num" style={{ fontWeight: 700 }}>
                    {Math.round(a.rating)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="muted small center">数字は レーティング ± RD (小さいほど確か)。順位は レーティング − 2 × RD の順です。</p>
    </>
  );
}
