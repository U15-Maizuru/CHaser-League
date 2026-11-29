import { useCallback, useEffect, useState } from 'react';
import { WARNING_TEXT } from '@league/invite/client';
import type { ApplicationView } from '../../shared/ipc';
import { bridge, errorText, unwrap } from '../bridge';
import { dateTime } from '../format';

const STATE_TEXT = { pending: '確認待ち', approved: '承認済み', rejected: '却下' } as const;

export function ApplicationsPage({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [list, setList] = useState<ApplicationView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 承認のときに直したニックネーム (ID → 入力中の文字)
  const [edits, setEdits] = useState<Record<string, string>>({});
  // 却下の理由を入力中の申請 (ID) と、その理由
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await unwrap(bridge.applications(filter)));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [filter]);

  useEffect(() => void load(), [load, refreshKey]);

  const run = async (id: string, action: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
      setRejecting(null);
      setEdits((e) => {
        const { [id]: _removed, ...rest } = e;
        return rest;
      });
      await load();
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const approve = (a: ApplicationView) => {
    const edited = (edits[a.id] ?? a.nickname).trim();
    return run(a.id, () => unwrap(bridge.approve(a.id, edited !== a.nickname ? edited : undefined)));
  };

  return (
    <section>
      <p className="lead">承認すると、申請した人が受付キーで状態を確かめたときに、招待コードが表示されます。ニックネームは、直してから承認できます。</p>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="表示する申請">
          <button type="button" className={filter === 'pending' ? 'seg__item seg__item--on' : 'seg__item'} onClick={() => setFilter('pending')}>
            確認待ち
          </button>
          <button type="button" className={filter === 'all' ? 'seg__item seg__item--on' : 'seg__item'} onClick={() => setFilter('all')}>
            すべて
          </button>
        </div>
        <button type="button" className="btn toolbar__end" onClick={() => void load()}>
          読み直す
        </button>
      </div>

      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}

      {list === null ? null : list.length === 0 ? (
        <p className="muted">{filter === 'pending' ? '確認待ちの申請はありません。' : '申請はまだありません。'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ニックネーム</th>
                <th>申請</th>
                <th>状態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.state === 'pending' ? (
                      <input
                        className="input"
                        value={edits[a.id] ?? a.nickname}
                        maxLength={16}
                        onChange={(e) => setEdits((s) => ({ ...s, [a.id]: e.target.value }))}
                        aria-label="ニックネーム (直して承認できます)"
                      />
                    ) : (
                      a.nickname
                    )}
                    {a.warnings.map((w) => (
                      <div key={w} className="warn">
                        ⚠ {WARNING_TEXT[w]}
                      </div>
                    ))}
                    {a.reason ? <div className="muted">理由: {a.reason}</div> : null}
                  </td>
                  <td>{dateTime(a.createdAt)}</td>
                  <td>{STATE_TEXT[a.state]}</td>
                  <td>
                    {a.state === 'pending' ? (
                      rejecting?.id === a.id ? (
                        <div className="inline">
                          <input
                            className="input"
                            placeholder="理由 (申請した人に見えます)"
                            value={rejecting.reason}
                            maxLength={100}
                            onChange={(e) => setRejecting({ id: a.id, reason: e.target.value })}
                            aria-label="却下の理由"
                          />
                          <button type="button" className="btn btn--danger" disabled={busy === a.id} onClick={() => void run(a.id, () => unwrap(bridge.reject(a.id, rejecting.reason.trim() || undefined)))}>
                            却下する
                          </button>
                          <button type="button" className="btn" onClick={() => setRejecting(null)}>
                            やめる
                          </button>
                        </div>
                      ) : (
                        <div className="inline">
                          <button type="button" className="btn btn--primary" disabled={busy === a.id} onClick={() => void approve(a)}>
                            承認
                          </button>
                          <button type="button" className="btn" disabled={busy === a.id} onClick={() => setRejecting({ id: a.id, reason: '' })}>
                            却下
                          </button>
                        </div>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
