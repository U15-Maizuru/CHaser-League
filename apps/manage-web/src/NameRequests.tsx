// 名前の申請: 本人が出した、ニックネームの確認。承認・却下・警告のないものをまとめて承認。
// 直して承認は、PC の管理アプリだけ (スマホでは、承認か却下)。承認すると、名前が決まる (ランキング・棋譜の名前もまとめて変わる)。

import { useState, type ReactNode } from 'react';
import { FLAG_LEVEL_TEXT } from '@league/invite/client';
import { api, type NameRequestView } from './api';
import { agoText } from './format';
import { Confirm, ErrorBox, Loading, Sheet, useAction, useLoad } from './ui';

const REASONS = ['別のニックネームにしてください', '本名ではない名前にしてください', '受け付けられない言葉が入っています'];

/** 何回目の申請か (最初のニックネームか、付け直しか) */
function countText(r: NameRequestView): string {
  return r.provisional ? '最初のニックネーム' : `${r.renameCount + 1} 回目の申請`;
}

export function NameRequests({ onChanged }: { onChanged: () => void }): ReactNode {
  const list = useLoad(() => api.nameRequests(), 30_000);
  const [rejecting, setRejecting] = useState<NameRequestView | null>(null);
  const [approving, setApproving] = useState<NameRequestView | null>(null);
  const [bulk, setBulk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = async (): Promise<void> => {
    await list.reload();
    onChanged();
  };

  const items = list.data?.requests ?? [];
  const clean = items.filter((r) => r.warnings.length === 0);
  const now = Date.now();

  return (
    <>
      <p className="muted small">本人が出した、ニックネームの申請です。承認すると、名前が決まります。警告のないものは、まとめて承認できます。</p>
      <ErrorBox message={list.error} />
      {list.data ? <p className="muted small">{`承認待ち ${items.length} 件 (警告あり ${items.length - clean.length} 件)`}</p> : null}
      {notice ? <p className="muted center">{notice}</p> : null}
      {clean.length > 0 ? (
        <button type="button" className="btn primary" style={{ width: '100%' }} onClick={() => setBulk(true)}>
          警告のない {clean.length} 件を承認
        </button>
      ) : null}
      {!list.data ? (
        list.error ? null : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <p className="muted center">承認待ちの申請は、ありません</p>
      ) : (
        items.map((r) => (
          <article key={r.serial} className={r.warnings.length > 0 ? 'card card--warn' : 'card'}>
            <div className="muted small">
              {r.current}
              {r.provisional ? ' (仮ID)' : ''} → 公開では {r.codename}
            </div>
            <div className="name" style={{ fontSize: 20, fontWeight: 700, overflowWrap: 'anywhere' }}>
              {r.requested}
            </div>
            <div className="muted small">
              {countText(r)} ・ {agoText(r.createdAt, now)} に申請 ・ {r.groupName}
            </div>
            {r.warnings.map((w) => (
              <p key={w} className="warn">
                {FLAG_LEVEL_TEXT.warning}: {w}
              </p>
            ))}
            <div className="row">
              <button type="button" className="btn" onClick={() => setRejecting(r)}>
                却下
              </button>
              <button type="button" className="btn primary" onClick={() => setApproving(r)}>
                承認
              </button>
            </div>
          </article>
        ))
      )}

      {approving ? <ApproveSheet req={approving} onClose={() => setApproving(null)} onDone={() => (setApproving(null), setNotice(null), void refresh())} /> : null}
      {rejecting ? <RejectSheet req={rejecting} onClose={() => setRejecting(null)} onDone={() => (setRejecting(null), setNotice(null), void refresh())} /> : null}
      {bulk ? (
        <BulkSheet
          count={clean.length}
          serials={clean.map((c) => c.serial)}
          onClose={() => setBulk(false)}
          onDone={(text) => (setBulk(false), setNotice(text), void refresh())}
        />
      ) : null}
    </>
  );
}

function ApproveSheet({ req, onClose, onDone }: { req: NameRequestView; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  return (
    <Confirm
      title="承認しますか"
      message={
        <>
          <p style={{ margin: '0 0 6px' }}>
            <strong>{req.current}</strong> のニックネームを、<strong>{req.requested}</strong> にします。
          </p>
          {req.warnings.map((w) => (
            <p key={w} className="warn">
              {w}
            </p>
          ))}
        </>
      }
      okLabel="承認する"
      busy={act.busy}
      error={act.error}
      onOk={() => void act.run(() => api.approveName(req.serial)).then((r) => r && onDone())}
      onClose={onClose}
    />
  );
}

function BulkSheet({ count, serials, onClose, onDone }: { count: number; serials: number[]; onClose: () => void; onDone: (text: string) => void }): ReactNode {
  const act = useAction();
  return (
    <Confirm
      title="まとめて承認しますか"
      message={<p style={{ margin: 0 }}>警告のない {count} 件を承認します。名前が決まり、ランキングなどの名前もまとめて変わります。警告のある申請は、承認しません。</p>}
      okLabel="まとめて承認"
      busy={act.busy}
      error={act.error}
      onOk={() =>
        void act
          .run(() => api.approveAllNames(serials))
          .then((r) => r && onDone(r.skipped.length > 0 ? `${r.approved} 件を承認しました (${r.skipped.length} 件は、承認しませんでした)` : `${r.approved} 件を承認しました`))
      }
      onClose={onClose}
    />
  );
}

function RejectSheet({ req, onClose, onDone }: { req: NameRequestView; onClose: () => void; onDone: () => void }): ReactNode {
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <Sheet title="却下しますか" onClose={onClose}>
      <div className="sheet-body">
        <strong>{req.requested}</strong> の申請を、却下します。理由は、本人に見えます。本人は、出し直せます。
      </div>
      <label className="field" htmlFor="name-reject-reason">
        理由 (省略できます)
      </label>
      <textarea id="name-reject-reason" value={reason} maxLength={100} onChange={(e) => setReason(e.target.value)} />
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
        <button type="button" className="btn danger" disabled={act.busy} onClick={() => void act.run(() => api.rejectName(req.serial, reason.trim())).then((r) => r && onDone())}>
          {act.busy ? '実行中…' : '却下する'}
        </button>
      </div>
    </Sheet>
  );
}
