import { useEffect, useState } from 'react';
import type { GroupView, RankingRowView, RankingView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';

/** grouped: グループの中の順位表 (全体の順位の列を足す) */
function Rows({ rows, ranked, ai, grouped = false }: { rows: (RankingRowView & { level?: number; style?: string })[]; ranked: boolean; ai?: boolean; grouped?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {ranked ? <th>順位</th> : null}
            {grouped ? <th>全体の順位</th> : null}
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
              {grouped ? <td>{r.overallRank ? r.overallRank : '—'}</td> : null}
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

/**
 * ランキング: 参加者どうしに見せる順位表 (ニックネームが出る)。CSV の保存と、印刷ができる。大会の結果に使う。
 * グループを選ぶと、そのグループの人だけにして、順位を付け直す (講習会の結果を印刷して配るときなど)。
 * initialGroup: 「グループ」の一覧から来たときの、最初に選んでおくグループ
 */
export function RankingPage({ initialGroup = null, onJumpHandled }: { initialGroup?: number | null; onJumpHandled?: () => void }) {
  /** 選んでいるグループ (null: 全体) */
  const [group, setGroup] = useState<number | null>(initialGroup);
  const { value: groups } = useRemote<GroupView[]>(() => bridge.groups());
  const { value, error, reload } = useRemote<RankingView>(() => bridge.ranking(group ?? undefined), [group]);
  const { error: actionError, message, run } = useAction();

  // 「グループ」から来たときの指定は、一度使ったら消す (次にメニューから開いたときは、全体)
  useEffect(() => {
    if (initialGroup !== null) onJumpHandled?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = group === null ? null : (groups?.find((g) => g.id === group) ?? null);
  const grouped = group !== null;

  return (
    <>
      <p className="lead no-print">参加者どうしに見せる順位表です (ニックネームが出ます)。公開用の呼び名は、「参加者」の画面で見られます。</p>
      <div className="toolbar no-print">
        <label>
          グループ{' '}
          <select className="input" value={group === null ? '' : String(group)} onChange={(e) => setGroup(e.target.value === '' ? null : Number(e.target.value))} aria-label="順位表のグループ">
            <option value="">全体</option>
            {(groups ?? []).map((g) => (
              <option key={g.id} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          onClick={() =>
            void run(async () => {
              const saved = await unwrap(bridge.saveRankingCsv(group ?? undefined));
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
      {chosen ? (
        <>
          <h2>グループ「{chosen.name}」の中の順位</h2>
          <p className="muted small">
            対戦は全体の中で組むので、レーティングは全体の順位表と同じです。このグループの人だけで並べて、順位を付け直しています。
            {chosen.fixed ? ' 公開申請のグループの人には、グループの中の順位は見せていません。' : chosen.hideRanking ? ' このグループの人には、グループの中の順位を見せていません (「グループ」の設定)。' : ''}
          </p>
        </>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />
      {value ? (
        <>
          <h3>順位</h3>
          {value.ranked.length === 0 ? <p className="muted">まだ、順位がついた人がいません（最初の何試合かが終わると載ります）。</p> : <Rows rows={value.ranked} ranked grouped={grouped} />}
          {value.provisional.length > 0 ? (
            <>
              <h3>試合が足りない人（暫定）</h3>
              <Rows rows={value.provisional} ranked={false} grouped={grouped} />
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
