import { useEffect, useState } from 'react';
import { api, type Me, type Ranking, type RankingRow } from '../api';
import { ratingText } from '../format';
import { t, tf } from '../i18n';

/** 順位を読み直す間隔 */
const REFRESH_MS = 10_000;

const clock = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

function Rows({ rows, mine, ranked }: { rows: RankingRow[]; mine: Set<string>; ranked: boolean }) {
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
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={mine.has(r.id) ? 'league-row--mine' : undefined}>
              {ranked ? <td className="league-rank">{r.rank}</td> : null}
              <td>{r.name}</td>
              <td>{ratingText(r.rating, r.rd)}</td>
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

/** me が null のときは、ログインしていない人が見ている (管理アプリで公開しているときだけ) */
export function RankingPage({ me }: { me: Me | null }) {
  const [data, setData] = useState<Ranking | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [loadedAt, setLoadedAt] = useState<number | null>(null);

  // 開いている間は、ときどき読み直す (試合は裏で進むので、順位が変わる)。画面が見えていないときは読まない
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      api
        .ranking()
        .then((r) => alive && (setData(r), setError(null), setLoadedAt(Date.now())))
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  const mine = new Set(me?.entries.map((e) => e.id) ?? []);

  return (
    <div className="page">
      <header className="page__head league-head">
        <h1 className="page-title">{t('ランキング')}</h1>
      </header>
      <div className="page__scroll league-stack">
        {error ? <p className="notice">{error}</p> : null}
        {loadedAt ? <p className="league-sub">{tf('{time} の順位 (自動で更新します)', { time: clock(loadedAt) })}</p> : null}
        {data ? (
          <>
            <section className="card league-card">
              {data.ranked.length === 0 ? <p className="league-sub">{t('まだ順位が出ていません。')}</p> : <Rows rows={data.ranked} mine={mine} ranked />}
              <p className="league-sub">{t('順位は、レーティング (強さの点数) から、不確かさ (試合が少ないほど大きい) を引いた値で決まります。試合が少ないうちは、順位がつきません。')}</p>
            </section>
            {data.provisional.length > 0 ? (
              <section className="card league-card">
                <h2 className="league-h2">{t('試合が足りない人 (順位はまだつきません)')}</h2>
                <Rows rows={data.provisional} mine={mine} ranked={false} />
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
