// 申請: 確認待ちを、承認・却下する。決まったものは、「決定済み」で見られる。
// 承認すると、招待コードが発行される (申請した人は、受付キーで受け取る)。却下の理由は、申請した人に見える。

import { useState, type ReactNode } from 'react';
import { WARNING_TEXT } from '@league/invite/client';
import { api, type ApplicationView } from './api';
import { agoText, jstShort } from './format';
import { Confirm, ErrorBox, Loading, Sheet, useAction, useLoad } from './ui';

type View = 'pending' | 'decided';

const REASONS = ['ニックネームを、本名ではないものに変えてください', 'ニックネームを、ほかの人と違うものに変えてください', '受け付けられない言葉が入っています'];

export function Applications({ onChanged }: { onChanged: () => void }): ReactNode {
  const [view, setView] = useState<View>('pending');
  const pending = useLoad(() => api.applications('pending'), 30_000);
  const decided = useLoad(() => api.applications('all'), 0);
  const [approving, setApproving] = useState<ApplicationView | null>(null);
  const [rejecting, setRejecting] = useState<ApplicationView | null>(null);

  const refresh = async (): Promise<void> => {
    await Promise.all([pending.reload(), decided.reload()]);
    onChanged();
  };

  const list = view === 'pending' ? pending : decided;
  const items = (list.data?.applications ?? []).filter((a) => (view === 'pending' ? a.state === 'pending' : a.state !== 'pending')).sort((a, b) => (view === 'pending' ? a.createdAt - b.createdAt : (b.decidedAt ?? 0) - (a.decidedAt ?? 0)));
  const now = Date.now();

  return (
    <>
      <div className="seg" role="group" aria-label="表示">
        <button type="button" aria-pressed={view === 'pending'} onClick={() => setView('pending')}>
          確認待ち{pending.data ? ` (${pending.data.applications.filter((a) => a.state === 'pending').length})` : ''}
        </button>
        <button type="button" aria-pressed={view === 'decided'} onClick={() => setView('decided')}>
          決定済み
        </button>
      </div>
      <ErrorBox message={list.error} />
      {!list.data ? (
        list.error ? null : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <p className="muted center">{view === 'pending' ? '確認待ちの申請は、ありません' : 'まだ、決めたものがありません'}</p>
      ) : (
        items.map((a) => (
          <article key={a.id} className="card">
            <div className="name" style={{ fontSize: 20, fontWeight: 700, overflowWrap: 'anywhere' }}>
              {a.nickname}
            </div>
            <div className="muted small">
              {view === 'pending' ? `${agoText(a.createdAt, now)} に申請` : `${a.state === 'approved' ? '承認' : '却下'} ${a.decidedAt ? jstShort(a.decidedAt) : ''}`}
            </div>
            {a.warnings.map((w) => (
              <p key={w} className="warn">
                {WARNING_TEXT[w]}
              </p>
            ))}
            {a.state === 'rejected' && a.reason ? <p className="muted small">理由: {a.reason}</p> : null}
            {view === 'pending' ? (
              <div className="row">
                <button type="button" className="btn" onClick={() => setRejecting(a)}>
                  却下
                </button>
                <button type="button" className="btn primary" onClick={() => setApproving(a)}>
                  承認
                </button>
              </div>
            ) : (
              <span className={`badge ${a.state === 'approved' ? 'ok' : 'bad'}`}>{a.state === 'approved' ? '承認済み' : '却下済み'}</span>
            )}
          </article>
        ))
      )}

      {approving ? <ApproveSheet app={approving} onClose={() => setApproving(null)} onDone={() => (setApproving(null), void refresh())} /> : null}
      {rejecting ? <RejectSheet app={rejecting} onClose={() => setRejecting(null)} onDone={() => (setRejecting(null), void refresh())} /> : null}
    </>
  );
}

function ApproveSheet({ app, onClose, onDone }: { app: ApplicationView; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  return (
    <Confirm
      title="承認しますか"
      message={
        <>
          <p style={{ margin: '0 0 6px' }}>
            ニックネーム <strong>{app.nickname}</strong> で、招待コードを発行します。
          </p>
          {app.warnings.map((w) => (
            <p key={w} className="warn">
              {WARNING_TEXT[w]}
            </p>
          ))}
        </>
      }
      okLabel="承認する"
      busy={act.busy}
      error={act.error}
      onOk={() => void act.run(() => api.approve(app.id)).then((r) => r && onDone())}
      onClose={onClose}
    />
  );
}

function RejectSheet({ app, onClose, onDone }: { app: ApplicationView; onClose: () => void; onDone: () => void }): ReactNode {
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <Sheet title="却下しますか" onClose={onClose}>
      <div className="sheet-body">
        <strong>{app.nickname}</strong> の申請を、却下します。理由は、申請した人に見えます。
      </div>
      <label className="field" htmlFor="reject-reason">
        理由 (省略できます)
      </label>
      <textarea id="reject-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      <div className="chips">
        {REASONS.map((r) => (
          <button key={r} type="button" className="chip" onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <ErrorBox message={act.error} />
      <div className="row">
        <button type="button" className="btn" onClick={onClose} disabled={act.busy}>
          やめる
        </button>
        <button type="button" className="btn danger" disabled={act.busy} onClick={() => void act.run(() => api.reject(app.id, reason.trim())).then((r) => r && onDone())}>
          {act.busy ? '実行中…' : '却下する'}
        </button>
      </div>
    </Sheet>
  );
}
