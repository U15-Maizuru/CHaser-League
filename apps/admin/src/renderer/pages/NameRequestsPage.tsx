import { useState } from 'react';
import { FLAG_LEVEL_TEXT } from '@league/invite/client';
import type { NameRequestView } from '../../shared/ipc';
import { ActionMenu, MenuItem } from '../components/ActionMenu';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { bridge, unwrap } from '../bridge';
import { dateTime } from '../format';
import { useAction, useRemote } from '../hooks';

/** 何回目の申請か。最初のニックネームか、付け直しか。回数が多い人は、目立たせる (何度も変えている) */
function countText(r: NameRequestView): { text: string; many: boolean } {
  if (r.provisional) return { text: '最初のニックネーム', many: false };
  const n = r.renameCount + 1;
  return { text: `${n} 回目の申請`, many: n >= 3 };
}

/**
 * 名前の申請: 本人が出した、ニックネームの確認。承認・直して承認・却下。警告のないものは、まとめて承認できる。
 * 承認すると、名前が決まる (仮ID の印と仮IDの期限が外れ、ランキング・棋譜の名前もまとめて変わる)。
 * 行に常に見えるのは「承認」と「その他」(直して承認・却下) だけ。まとめて承認は、警告のないものだけ (警告のあるものは、1 件ずつ)
 */
export function NameRequestsPage({ onChanged }: { onChanged: () => void }) {
  const { value: list, setValue: setList, error, reload } = useRemote<NameRequestView[]>(() => bridge.nameRequests());
  const { error: actionError, message, run } = useAction();
  const [busy, setBusy] = useState(false);
  /** 直して承認している申請と、直した名前 */
  const [fixing, setFixing] = useState<{ r: NameRequestView; value: string } | null>(null);
  /** 却下している申請と、理由 */
  const [rejecting, setRejecting] = useState<{ r: NameRequestView; reason: string } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const clean = (list ?? []).filter((r) => r.warnings.length === 0);

  const approve = (r: NameRequestView) =>
    run(async () => {
      await unwrap(bridge.approveNameRequest(r.serial));
      await reload();
      onChanged();
      return `「${r.requested}」を承認しました`;
    });

  const approveFixed = async () => {
    if (!fixing) return;
    const f = fixing;
    setBusy(true);
    try {
      await run(async () => {
        await unwrap(bridge.approveNameRequest(f.r.serial, f.value.trim()));
        await reload();
        onChanged();
        return `「${f.value.trim()}」で承認しました`;
      });
    } finally {
      setBusy(false);
      setFixing(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    const j = rejecting;
    setBusy(true);
    try {
      await run(async () => {
        await unwrap(bridge.rejectNameRequest(j.r.serial, j.reason.trim() || undefined));
        await reload();
        onChanged();
        return `「${j.r.requested}」を却下しました。本人は、出し直せます`;
      });
    } finally {
      setBusy(false);
      setRejecting(null);
    }
  };

  const approveAll = async () => {
    setBusy(true);
    try {
      await run(async () => {
        const r = await unwrap(bridge.approveAllNameRequests(clean.map((c) => c.serial)));
        setList(await unwrap(bridge.nameRequests()));
        onChanged();
        const skipped = r.skipped.length > 0 ? ` (${r.skipped.length} 件は、承認しませんでした: ${r.skipped.map((s) => `「${s.requested}」${s.reason}`).join('、')})` : '';
        return `${r.approved} 件を承認しました${skipped}`;
      });
    } finally {
      setBusy(false);
      setConfirmAll(false);
    }
  };

  return (
    <>
      <p className="lead">
        本人が、最初のニックネームを決めたり、付け直したくなったりしたときに出した申請です。承認すると、名前が決まります。承認するまで、本人は、いまの名前 (仮IDのままの人は、呼び名) のまま遊べます。
        本名らしいものには、警告が出ます。警告のないものは、まとめて承認できます。
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      <div className="toolbar">
        <button type="button" className="btn btn--primary" disabled={clean.length === 0} onClick={() => setConfirmAll(true)}>
          警告のない {clean.length} 件を承認
        </button>
        <span className="muted small">{list === null ? '' : `承認待ち ${list.length} 件 (警告あり ${list.length - clean.length} 件)`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>

      {list === null ? null : list.length === 0 ? (
        <p className="muted">承認待ちの申請は、ありません。</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>いまの名前</th>
                <th>申請された名前</th>
                <th>グループ</th>
                <th>申請</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const c = countText(r);
                return (
                  <tr key={r.serial} className={r.warnings.length > 0 ? 'row--warn' : undefined}>
                    <td>
                      {r.current}
                      {r.provisional ? <span className="muted small"> (仮ID)</span> : null}
                      <div className="muted small">公開では: {r.codename}</div>
                    </td>
                    <td>
                      <strong>{r.requested}</strong>
                      {/* 許可待ちの「印」と同じ札 (警告は橙) */}
                      {r.warnings.length > 0 ? (
                        <ul className="flags">
                          {r.warnings.map((w) => (
                            <li key={w} className="flag flag--warning">
                              <span className="flag__level">{FLAG_LEVEL_TEXT.warning}</span> {w}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="nowrap">{r.groupName}</td>
                    <td className="nowrap">
                      <span className={c.many ? 'warn' : undefined}>{c.text}</span>
                      <div className="muted small">{dateTime(r.createdAt)}</div>
                    </td>
                    <td>
                      <div className="inline">
                        <button type="button" className="btn btn--primary" onClick={() => void approve(r)}>
                          承認
                        </button>
                        <ActionMenu label="その他" align="end">
                          {(close) => (
                            <>
                              <MenuItem
                                onClick={() => {
                                  close();
                                  setFixing({ r, value: r.requested });
                                }}
                              >
                                直して承認…
                              </MenuItem>
                              <MenuItem
                                onClick={() => {
                                  close();
                                  setRejecting({ r, reason: '' });
                                }}
                              >
                                却下…
                              </MenuItem>
                            </>
                          )}
                        </ActionMenu>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {confirmAll ? (
        <ConfirmDialog title={`警告のない ${clean.length} 件を承認しますか？`} confirmLabel="まとめて承認" busy={busy} onConfirm={() => void approveAll()} onCancel={() => setConfirmAll(false)}>
          <p className="dialog__names">
            {clean
              .slice(0, 12)
              .map((c) => `${c.current} → ${c.requested}`)
              .join('、')}
            {clean.length > 12 ? ` ほか ${clean.length - 12} 件` : ''}
          </p>
          <p>承認すると、その人たちの名前が決まります。ランキング・対戦の記録の名前も、まとめて変わります。警告のある申請は、承認しません (1 件ずつ確かめます)。</p>
        </ConfirmDialog>
      ) : null}

      {fixing ? (
        <ConfirmDialog
          title="直して承認"
          confirmLabel="この名前で承認"
          busy={busy}
          confirmDisabled={fixing.value.trim() === ''}
          onConfirm={() => void approveFixed()}
          onCancel={() => setFixing(null)}
        >
          <div className="menu__form">
            <p>
              申請: <strong>{fixing.r.requested}</strong>
            </p>
            <label>
              承認する名前{' '}
              <input className="input" maxLength={16} value={fixing.value} onChange={(e) => setFixing({ ...fixing, value: e.target.value })} aria-label="承認する名前" />
            </label>
            <p className="menu__note">検査 (文字・NG ワード・ほかの人との重複) を通った名前だけ、承認できます。</p>
          </div>
        </ConfirmDialog>
      ) : null}

      {rejecting ? (
        <ConfirmDialog title="申請を却下" confirmLabel="却下する" level="warn" busy={busy} onConfirm={() => void reject()} onCancel={() => setRejecting(null)}>
          <div className="menu__form">
            <p>
              申請: <strong>{rejecting.r.requested}</strong>
            </p>
            <label>
              理由 (本人に見えます){' '}
              <input className="input" maxLength={100} value={rejecting.reason} placeholder="例: 別の名前にしてください" onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })} aria-label="却下の理由" />
            </label>
            <p className="menu__note">却下しても、本人は、別のニックネームを出し直せます。</p>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
