import type { RankingRowView, RankingView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';

function Rows({ rows, ranked, ai }: { rows: (RankingRowView & { level?: number; style?: string })[]; ranked: boolean; ai?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {ranked ? <th>順位</th> : null}
            <th>名前</th>
            <th>レーティング</th>
            <th>試合</th>
            <th>勝ち / 引き分け / 負け</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {ranked ? <td>{r.rank}</td> : null}
              <td>
                {r.name}
                {ai ? <span className="muted small"> Lv.{r.level} {r.style}</span> : null}
              </td>
              <td>{Math.round(r.rating)}</td>
              <td>{r.games}</td>
              <td>
                {r.wins} / {r.draws} / {r.losses}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** ランキング: 参加者どうしに見せる順位表 (ニックネームが出る)。CSV の保存と、印刷ができる。大会の結果に使う */
export function RankingPage() {
  const { value, error, reload } = useRemote<RankingView>(() => bridge.ranking());
  const { error: actionError, message, run } = useAction();

  return (
    <>
      <p className="lead no-print">参加者どうしに見せる順位表です (ニックネームが出ます)。公開用の呼び名は、「参加者」の画面で見られます。</p>
      <div className="toolbar no-print">
        <button
          type="button"
          className="btn"
          onClick={() =>
            void run(async () => {
              const saved = await unwrap(bridge.saveRankingCsv());
              return saved ? `保存しました: ${saved.path} (ニックネームが入っています。共有しないでください)` : undefined;
            })
          }
        >
          CSV で保存
        </button>
        <button type="button" className="btn" onClick={() => window.print()}>
          印刷
        </button>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />
      {value ? (
        <>
          <h3>順位</h3>
          {value.ranked.length === 0 ? <p className="muted">まだ、順位がついた人がいません（最初の何試合かが終わると載ります）。</p> : <Rows rows={value.ranked} ranked />}
          {value.provisional.length > 0 ? (
            <>
              <h3>試合が足りない人（暫定）</h3>
              <Rows rows={value.provisional} ranked={false} />
            </>
          ) : null}
          {value.anchors.length > 0 ? (
            <>
              <h3>組み込みの AI</h3>
              <Rows rows={value.anchors} ranked={false} ai />
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
