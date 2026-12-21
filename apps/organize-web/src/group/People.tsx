// 参加者の一覧と、選んだ人への対応 (カードの印刷・期限・停止・ログインの解除・移す・名前を直す)

import { useMemo, useState, type ReactNode } from 'react';
import { api, withStepUp, type OrganizerGroupView, type OrganizerMeView, type OrganizerPersonView, type PeopleOp } from '../api';
import { STATUS_TEXT, expiryText, lastLoginText } from '../logic';
import { ErrorBox, Loading, useAction, type useLoad } from '../ui';
import type { Card } from './card';
import { AskSheet, type Ask } from './PeopleSheets';

export function People(props: { me: OrganizerMeView; group: OrganizerGroupView; load: ReturnType<typeof useLoad<OrganizerPersonView[]>>; onChanged: () => Promise<void>; onPrint: (cards: Card[]) => void; onIssue: () => void }): ReactNode {
  const { me, group, load } = props;
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const { busy, error, run, clear } = useAction();
  const list = useMemo(() => load.data ?? [], [load.data]);
  const serials = [...selected].filter((s) => list.some((p) => p.serial === s));
  const toggle = (s: number): void => {
    const next = new Set(selected);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    setSelected(next);
    setMessage(null);
  };
  const op = (kind: PeopleOp, body: Record<string, unknown>, done: (n: number) => string) =>
    run(async () => {
      const r = await api.people_(kind, { serials, ...body });
      setAsk(null);
      setMessage(done(r.changed));
      await props.onChanged();
    });
  const others = me.groups.filter((g) => g.id !== group.id && !g.pending);

  if (load.loading && !load.data) return <Loading />;
  return (
    <section className="card">
      <h2>参加者 ({list.length} 人)</h2>
      <ErrorBox message={load.error} />
      {list.length === 0 ? (
        <p className="muted">
          参加者はいません。{' '}
          <button type="button" className="btn link" onClick={props.onIssue}>
            参加コードを発行する
          </button>
        </p>
      ) : null}
      {/* 一括の操作は、表の上に (選んだとき、画面の外に出ないように) */}
      {list.length > 0 && serials.length === 0 ? <p className="muted small">左の □ で選ぶと、カードの印刷・期限を延ばす・コードを停止・ログインを解除 などができます。</p> : null}
      <div className="actions" hidden={serials.length === 0}>
        <span className="muted small">選んだ {serials.length} 人を:</span>
        <button
          type="button"
          className="btn small primary"
          disabled={busy || serials.length === 0}
          onClick={() =>
            void run(async () => {
              const cards = await withStepUp(() => api.cards(serials));
              props.onPrint(cards);
            })
          }
        >
          カードを印刷
        </button>
        <button type="button" className="btn small" disabled={serials.length === 0} onClick={() => (clear(), setValue(''), setAsk({ kind: 'extend' }))}>
          期限を延ばす
        </button>
        <button type="button" className="btn small" disabled={serials.length === 0} onClick={() => (clear(), setAsk({ kind: 'stop' }))}>
          コードを停止
        </button>
        <button type="button" className="btn small" disabled={busy || serials.length === 0} onClick={() => void op('unstop', {}, (n) => `${n} 人のコードの停止を解除しました`)}>
          停止を解除
        </button>
        <button type="button" className="btn small" disabled={busy || serials.length === 0} onClick={() => void op('logout', {}, (n) => `${n} 人のログインを解除しました`)}>
          ログインを解除
        </button>
        <button type="button" className="btn small" disabled={serials.length === 0} onClick={() => (clear(), setValue(''), setAsk({ kind: 'login-keep' }))}>
          ログインを残す長さ
        </button>
        <button type="button" className="btn small" disabled={serials.length === 0} onClick={() => (clear(), setValue(''), setAsk({ kind: 'candidates' }))}>
          候補の数
        </button>
        {others.length > 0 ? (
          <button type="button" className="btn small" disabled={serials.length === 0} onClick={() => (clear(), setValue(String(others[0]!.id)), setAsk({ kind: 'move' }))}>
            ほかの講座へ移す
          </button>
        ) : null}
      </div>
      {message ? <p className="ok">{message}</p> : null}
      <ErrorBox message={ask ? null : error} />
      {list.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label="全員を選ぶ" checked={serials.length === list.length} onChange={(e) => (setSelected(new Set(e.target.checked ? list.map((p) => p.serial) : [])), setMessage(null))} />
                </th>
                <th>ニックネーム</th>
                <th>呼び名</th>
                <th>コード</th>
                <th>期限</th>
                <th>最後のログイン</th>
                <th>対戦</th>
                <th>成績</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.serial} className={p.status === 'active' ? '' : 'dim'}>
                  <td>
                    <input type="checkbox" aria-label={`${p.nickname} を選ぶ`} checked={selected.has(p.serial)} onChange={() => toggle(p.serial)} />
                  </td>
                  <td>
                    {p.nickname}
                    {p.provisional ? <span className="muted small"> (仮ID)</span> : null}
                  </td>
                  <td className="nowrap">{p.codename}</td>
                  <td className="nowrap">{STATUS_TEXT[p.status]}</td>
                  <td>
                    <span className="nowrap">{expiryText(p.expiresAt)}</span>
                    {p.expiryLocked ? <span className="muted small line">管理者が決めています</span> : null}
                  </td>
                  <td className="nowrap">{lastLoginText(p.lastLoginAt)}</td>
                  <td className="small">{p.playText}</td>
                  <td className="small">
                    {p.entry ? `${p.entry.rating} ・ ${p.entry.wins}勝${p.entry.losses}敗${p.entry.draws}分${p.entry.groupRank ? ` ・ 講座で ${p.entry.groupRank} 位` : ''}` : '-'}
                  </td>
                  <td className="nowrap">
                    <button
                      type="button"
                      className="btn small"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const c = await withStepUp(() => api.code(p.serial));
                          clear();
                          setAsk({ kind: 'code', card: c });
                        })
                      }
                    >
                      コードを見る
                    </button>{' '}
                    <button type="button" className="btn small" onClick={() => (clear(), setValue(p.provisional ? '' : p.nickname), setAsk({ kind: 'rename', person: p }))}>
                      名前を直す
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {ask ? (
        <AskSheet
          ask={ask}
          count={serials.length}
          group={group}
          others={others}
          value={value}
          setValue={setValue}
          busy={busy}
          error={error}
          onClose={() => setAsk(null)}
          op={op}
          onPrint={props.onPrint}
          onRename={(serial) =>
            void run(async () => {
              await api.rename(serial, value);
              setAsk(null);
              setMessage('ニックネームを直しました');
              await props.onChanged();
            })
          }
        />
      ) : null}
    </section>
  );
}
