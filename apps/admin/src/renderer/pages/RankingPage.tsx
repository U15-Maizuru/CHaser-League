import { RANKING_SCOPE_TEXT, type RankingScope } from '@league/invite/client';
import { useEffect, useState } from 'react';
import type { GroupView, RankingRowView, RankingView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';

/** 管理者が見る順位表で、本人が選んでいる「順位表にのせる範囲」の印 (いつもの「参加者みんなの順位表まで」には付けない) */
function scopeMark(scope: RankingScope | undefined): string | null {
  if (scope === undefined || scope === 'all') return null;
  return RANKING_SCOPE_TEXT[scope];
}

/** grouped: グループの中の順位表 (全体の順位の列を足す)。名前の横に、順位表にのせる範囲の印 (管理者が見る表だけ) */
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
                {scopeMark(r.visibility) ? <span className="muted small"> (順位表: {scopeMark(r.visibility)})</span> : null}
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
 * ランキング: 管理者が見る順位表 (全員とニックネーム。本人が選んだ、順位表にのせる範囲の印つき)。CSV の保存と、印刷ができる。大会の結果に使う。
 * 「掲示用」にすると、参加者が見るのと同じになる (順位表にのせていない人を除き、順位を付け直す。名前も、その範囲の参加者に見せるもの)。
 * 教室に貼る・配るときは掲示用、成績をつけるときは、ふつうの表を使う。
 * グループを選ぶと、そのグループの人だけにして、順位を付け直す (講習会の結果を印刷して配るときなど)。
 * initialGroup: 「グループ」の一覧から来たときの、最初に選んでおくグループ
 */
export function RankingPage({ initialGroup = null, onJumpHandled }: { initialGroup?: number | null; onJumpHandled?: () => void }) {
  /** 選んでいるグループ (null: 全体) */
  const [group, setGroup] = useState<number | null>(initialGroup);
  /** 掲示用 (参加者が見るのと同じ) */
  const [posting, setPosting] = useState(false);
  const { value: groups } = useRemote<GroupView[]>(() => bridge.groups());
  const { value, error, reload } = useRemote<RankingView>(() => bridge.ranking(group ?? undefined, posting), [group, posting]);
  const { error: actionError, message, run } = useAction();

  // 「グループ」から来たときの指定は、一度使ったら消す (次にメニューから開いたときは、全体)
  useEffect(() => {
    if (initialGroup !== null) onJumpHandled?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = group === null ? null : (groups?.find((g) => g.id === group) ?? null);
  const grouped = group !== null;

  return (
    <>
      <p className="lead no-print">
        {posting
          ? '掲示用: 参加者が見るのと同じ順位表です。順位表にのせていない人を除いて、順位を付け直しています。ニックネームを見せていない人は、呼び名です。'
          : '全員の順位表です (ニックネームが入っています)。順位表にのせる範囲を選んでいる人には、名前の横に印があります。教室に貼る・配るときは「掲示用」にしてください。'}
      </p>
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
        <label className="check">
          <input type="checkbox" checked={posting} onChange={(e) => setPosting(e.target.checked)} /> 掲示用
        </label>
        <button
          type="button"
          className="btn"
          onClick={() =>
            void run(async () => {
              const saved = await unwrap(bridge.saveRankingCsv(group ?? undefined, posting));
              if (!saved) return undefined;
              return posting ? `保存しました: ${saved.path} (掲示用)` : `保存しました: ${saved.path} (全員のニックネームが入っています。共有しないでください)`;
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
            {chosen.fixed ? ' 一般参加のグループの人には、グループの中の順位は見せていません。' : chosen.hideRanking ? ' このグループの人には、グループの中の順位を見せていません (「グループ」の設定)。' : ''}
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
