// 参加者: 検索と、対戦・ランキングから外す／戻す。コードの再表示・失効・ニックネームの直しは、PC の管理アプリだけ。

import { useMemo, useState, type ReactNode } from 'react';
import { api, type ParticipantView } from './api';
import { Confirm, ErrorBox, Loading, useAction, useLoad } from './ui';

const STATUS_TEXT: Record<ParticipantView['status'], string> = { active: '対戦中', suspended: '停止中', retired: '引退' };

/** 検索 (ニックネームと公開用の呼び名。全角・半角の英字の大小は区別しない) */
export function filterPeople(list: ParticipantView[], query: string): ParticipantView[] {
  const q = query.normalize('NFKC').trim().toLowerCase();
  if (!q) return list;
  return list.filter((p) => p.nickname.normalize('NFKC').toLowerCase().includes(q) || p.codename.normalize('NFKC').toLowerCase().includes(q));
}

export function People(): ReactNode {
  const load = useLoad(() => api.participants().then((r) => r.participants), 0);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<ParticipantView | null>(null);
  const act = useAction();

  const shown = useMemo(() => filterPeople(load.data ?? [], query), [load.data, query]);
  // 操作のあと、一覧の中の同じ人を見つけ直す (外した状態が、板に反映される)
  const current = target ? (load.data?.find((p) => p.userId === target.userId) ?? target) : null;

  const toggle = async (p: ParticipantView): Promise<void> => {
    const r = await act.run(() => api.setExcluded(p.userId, !p.excluded));
    if (r) {
      load.set(r.participants);
      setTarget(null);
    }
  };

  return (
    <>
      <input type="search" placeholder="ニックネームで探す" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="参加者を探す" style={{ marginTop: 8 }} />
      <ErrorBox message={load.error} />
      {!load.data ? (
        load.error ? null : (
          <Loading />
        )
      ) : shown.length === 0 ? (
        <p className="muted center">{query ? '見つかりません' : 'まだ参加者がいません'}</p>
      ) : (
        <section className="card" style={{ padding: '4px 12px' }}>
          <p className="muted small" style={{ margin: '8px 0 0' }}>
            {shown.length} 人
          </p>
          <ul className="list">
            {shown.map((p) => (
              <li key={p.userId}>
                <button type="button" className="item" onClick={() => setTarget(p)}>
                  <span className="grow">
                    <span className="name">{p.nickname}</span>
                    <br />
                    <span className="muted small num">
                      レーティング {p.rating} ・ {p.games} 試合
                    </span>
                  </span>
                  {p.excluded ? <span className="badge bad">外している</span> : <span className={`badge ${p.status === 'active' ? 'ok' : ''}`}>{STATUS_TEXT[p.status]}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {current ? (
        <Confirm
          title={current.nickname}
          message={
            <>
              <p style={{ margin: '0 0 8px' }}>
                {current.excluded
                  ? '対戦とランキングから外しています。戻すと、また対戦します。'
                  : '対戦とランキングから外します。外している間は、本人はエントリーし直せません。いつでも戻せます。'}
              </p>
              <dl className="kv">
                <dt>状態</dt>
                <dd>{current.excluded ? '外している' : STATUS_TEXT[current.status]}</dd>
                <dt>レーティング</dt>
                <dd className="num">{current.rating}</dd>
                <dt>試合の数</dt>
                <dd className="num">{current.games}</dd>
                {current.candidateLimit !== undefined && (current.candidateLimit > 0 || (current.candidates?.length ?? 0) > 0) ? (
                  <>
                    <dt>代表の候補</dt>
                    <dd>
                      {current.candidates?.length ?? 0} つ (持てるのは {current.candidateLimit} つまで)
                    </dd>
                  </>
                ) : null}
              </dl>
            </>
          }
          okLabel={current.excluded ? '対戦に戻す' : '対戦から外す'}
          danger={!current.excluded}
          busy={act.busy}
          error={act.error}
          onOk={() => void toggle(current)}
          onClose={() => {
            setTarget(null);
            act.clear();
          }}
        />
      ) : null}
    </>
  );
}
