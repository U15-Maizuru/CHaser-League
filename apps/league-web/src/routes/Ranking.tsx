import { LoginBadge } from './LoginBadge';
import { useEffect, useState } from 'react';
import { ApiError, api, type AnchorRow, type Me, type Ranking, type RankingRow } from '../api';
import { dateTime, ratingText } from '../format';
import { t, tf } from '../i18n';

/** 順位を読み直す間隔 */
const REFRESH_MS = 60_000; // 開いたままの人が多くても、サーバーの通信量が増えすぎないように

/** みんなの順位か、自分のグループの中の順位か。最後に選んだものを、このブラウザに覚えておく */
type Scope = 'all' | 'group';
const SCOPE_KEY = 'league.rankingScope';

/** 最初に見せる方: グループの中の順位を見られる人は、覚えている方 (はじめては、自分のグループ)。見られない人は、みんな */
function initialScope(canGroup: boolean): Scope {
  if (!canGroup) return 'all';
  try {
    return localStorage.getItem(SCOPE_KEY) === 'all' ? 'all' : 'group';
  } catch {
    return 'group';
  }
}

const clock = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** 順位表の 1 行。AI (anchor) の行には、段階と戦い方がつく */
type Row = RankingRow & { ai?: AnchorRow };

/** 順位のついた人と AI を、順位を決める値 (score) の高い順に並べる。AI に順位の番号はつけない */
function withAnchors(ranked: RankingRow[], anchors: AnchorRow[]): Row[] {
  const rows: Row[] = [...ranked, ...anchors.map((a): Row => ({ ...a, ai: a }))];
  return rows.sort((x, y) => y.score - x.score);
}

/** 勝ち / 引き分け / 負け */
const wdl = (r: RankingRow): string => `${r.wins} / ${r.draws} / ${r.losses}`;

/**
 * 組み込みの AI は、参加者の行のあいだに引く「強さの目安の線」にする (行全体に点線を通し、名前と成績を、小さな文字で線の上に乗せる)。順位はつけない。
 * 広い画面: レーティング・試合・勝敗を、参加者と同じ列に出す。狭い画面: 名前の列が広がって見出しが折れるので、表の幅いっぱいの 1 つのセルに並べる (CSS で切り替える)
 */
function AnchorLine({ r, ai, ranked, grouped, columns }: { r: RankingRow; ai: AnchorRow; ranked: boolean; grouped: boolean; columns: number }) {
  const label = (
    <>
      <span aria-hidden="true">🤖</span> Lv.{ai.level} {r.name}
    </>
  );
  return (
    <>
      <tr className="league-row--ai league-row--ai-wide" title={ai.summary}>
        {ranked ? <td /> : null}
        <td>
          <span className="league-ai-chip">
            {label}
            <span className="league-ai-style"> {ai.style}</span>
          </span>
        </td>
        <td>
          <span className="league-ai-chip">{ratingText(r.rating, r.rd)}</span>
        </td>
        <td>
          <span className="league-ai-chip">{r.games}</span>
        </td>
        <td>
          <span className="league-ai-chip">{wdl(r)}</span>
        </td>
        {grouped ? <td /> : null}
      </tr>
      <tr className="league-row--ai league-row--ai-narrow" title={ai.summary}>
        <td colSpan={columns}>
          <span className="league-ai-chip">
            {label} · {ratingText(r.rating, r.rd)} · {tf('{n} 試合', { n: r.games })} · {wdl(r)}
          </span>
        </td>
      </tr>
    </>
  );
}

/** grouped: 自分のグループの中の順位表 (みんなの中の順位の列を足す) */
function Rows({ rows, mine, ranked, grouped = false }: { rows: Row[]; mine: Set<string>; ranked: boolean; grouped?: boolean }) {
  // 全部の列の数 (狭い画面の AI の線は、これを 1 つのセルにする)
  const columns = (ranked ? 1 : 0) + 4 + (grouped ? 1 : 0);
  return (
    <div className="league-table-wrap">
      <table className="league-table">
        <thead>
          <tr>
            {ranked ? <th>{t('順位')}</th> : null}
            <th>{t('名前')}</th>
            <th>{t('レーティング')}</th>
            <th>{t('試合')}</th>
            <th>{t('勝ち/引き分け/負け')}</th>
            {grouped ? <th>{t('みんなの中で')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            if (r.ai) return <AnchorLine key={r.id} r={r} ai={r.ai} ranked={ranked} grouped={grouped} columns={columns} />;
            const isMine = mine.has(r.id);
            return (
              <tr key={r.id} className={isMine ? 'league-row--mine' : undefined} aria-current={isMine ? 'true' : undefined}>
                {ranked ? (
                  <td className="league-rank">
                    {/* 1〜3 位は金・銀・銅の札 */}
                    <span className={`league-rank__badge${r.rank && r.rank <= 3 ? ` league-rank__badge--${r.rank}` : ''}`}>{r.rank}</span>
                  </td>
                ) : null}
                <td>
                  {r.name} {r.fresh ? <span className="league-fresh">{t('新しいプログラム')}</span> : null}
                </td>
                <td>{ratingText(r.rating, r.rd)}</td>
                <td>{r.games}</td>
                <td>{wdl(r)}</td>
                {grouped ? <td>{r.overallRank ? tf('{n} 位', { n: r.overallRank }) : '—'}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** me が null のときは、ログインしていない人が見ている (管理アプリで公開しているときだけ) */
export function RankingPage({ me }: { me: Me | null }) {
  // グループの名前は出さない (管理者の管理用の名前なので)。「自分のグループ」とだけ出す
  const canGroup = me?.groupRanking === true;
  const [scope, setScopeState] = useState<Scope>(() => initialScope(canGroup));
  const [data, setData] = useState<Ranking | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [loadedAt, setLoadedAt] = useState<number | null>(null);

  const setScope = (s: Scope) => {
    if (s === scope) return;
    setData(null);
    setScopeState(s);
    try {
      localStorage.setItem(SCOPE_KEY, s);
    } catch {
      /* 覚えられなくても、切り替えはできる */
    }
  };
  // ログインし直しなどで、見られなくなったら、みんなに戻す
  if (scope === 'group' && !canGroup) setScopeState('all');
  const grouped = scope === 'group' && canGroup;

  // 開いている間は、ときどき読み直す (試合は裏で進むので、順位が変わる)。画面が見えていないときは読まない
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      api
        .ranking(grouped ? 'group' : 'all')
        .then((r) => alive && (setData(r), setError(null), setLoadedAt(Date.now())))
        .catch((e: unknown) => {
          if (!alive) return;
          // 開いている間に、管理者がグループの中の順位を見せないようにしたときは、みんなの順位に戻す
          if (grouped && e instanceof ApiError && e.status === 403) return void (setData(null), setScopeState('all'));
          setError(e instanceof Error ? e.message : String(e));
        });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [grouped]);

  const mine = new Set(me?.entries.map((e) => e.id) ?? []);
  // 表に並ぶ参加者の数 (グループの表では、グループの人数)
  const people = data ? data.ranked.length + data.provisional.length : 0;
  // 自分を、この順位表にのせていないとき (マイページで選べる)。のせていない人は、表に入らない
  const unlisted = me ? (grouped ? me.profile.ranking === 'none' : me.profile.ranking === 'none' || me.profile.ranking === 'group') : false;

  return (
    <div className="page">
      <header className="page__head league-head">
        <h1 className="page-title">{t('ランキング')}</h1>
        {me ? <LoginBadge me={me} /> : null}
      </header>
      <div className="page__scroll league-stack">
        {canGroup ? (
          <div className="seg league-scope" role="tablist" aria-label={t('順位をくらべる人')}>
            <button type="button" className="seg__btn" role="tab" aria-selected={!grouped} onClick={() => setScope('all')}>
              {t('みんな')}
            </button>
            <button type="button" className="seg__btn" role="tab" aria-selected={grouped} onClick={() => setScope('group')}>
              {t('自分のグループ')}
            </button>
          </div>
        ) : null}
        {error ? <p className="notice">{error}</p> : null}
        {loadedAt ? (
          <p className="league-sub">
            {tf('{time} の順位 (自動で更新します)', { time: clock(loadedAt) })}
            {data?.lastPairAt ? ` · ${tf('最後の試合: {time}', { time: dateTime(data.lastPairAt) })}` : ''}
            {data?.batch ? ` · ${t('試合は、まとめて行います')}` : ''}
          </p>
        ) : null}
        {data ? (
          <>
            <section className="card league-card">
              {grouped ? <p className="league-sub">{tf('自分のグループの {n} 人の中での順位です。対戦の相手は、グループに関係なく、みんなの中から選ばれます。', { n: people })}</p> : null}
              {unlisted ? <p className="league-sub">{t('自分は、この順位表にのせていません。マイページの「名前と順位表の設定」で変えられます。')}</p> : null}
              {grouped && people <= 1 ? <p className="league-sub">{t('自分のグループには、まだ順位をくらべる人がいません。')}</p> : null}
              {people === 0 && data.anchors.length > 0 ? <p className="league-sub">{t('まだ、順位のついた参加者はいません。いまは、組み込みの AI だけを表示しています。')}</p> : null}
              {data.ranked.length === 0 && data.anchors.length === 0 ? <p className="league-sub">{t('まだ順位が出ていません。')}</p> : <Rows rows={withAnchors(data.ranked, data.anchors)} mine={mine} ranked grouped={grouped} />}
              <p className="league-sub">{t('順位は、レーティング (強さの点数) から、不確かさ (試合が少ないほど大きい) を引いた値で決まります。試合が少ないうちは、順位がつきません。')}</p>
              {data.ranked.some((r) => r.fresh) ? <p className="league-sub">{t('「新しいプログラム」は、プログラムを入れ替えたばかりの人です。試合が進むと、順位が変わります。')}</p> : null}
              {data.anchors.length > 0 ? <p className="league-sub">{t('🤖 の線は、組み込みの AI の強さの目安です。AI も、参加者と同じように自動で対戦しています。')}</p> : null}
            </section>
            {data.provisional.length > 0 ? (
              <section className="card league-card">
                <h2 className="league-h2">{t('試合が足りない人 (順位はまだつきません)')}</h2>
                <Rows rows={data.provisional} mine={mine} ranked={false} grouped={grouped} />
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
