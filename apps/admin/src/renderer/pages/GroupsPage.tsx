import { useState } from 'react';
import type { GroupView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { bridge, unwrap } from '../bridge';
import { dateTime } from '../format';
import { useAction, useRemote } from '../hooks';

const daysText = (days: number | null): string => (days === null ? '期限なし' : `${days} 日`);

/**
 * グループ (講習会・大会などの単位) の管理: 作る・名前と有効日数を直す・消す。
 * 有効日数は、そのグループの既定 (一括発行と、期限の延長の既定になる)。メンバーがいるグループは、消せない (先に、別のグループへ移す)。
 * 公開申請のグループは、固定 (名前・有効日数の変更と、削除はできない。有効日数は、サーバーの設定)
 */
export function GroupsPage({ onShowMembers }: { onShowMembers?: (id: number) => void }) {
  const { value: groups, setValue: setGroups, error, reload } = useRemote<GroupView[]>(() => bridge.groups());
  const { error: actionError, message, run } = useAction();

  // 作る
  const [newName, setNewName] = useState('');
  const [newDays, setNewDays] = useState('');
  const [newNoExpiry, setNewNoExpiry] = useState(false);
  // 直している行
  const [editing, setEditing] = useState<{ id: number; name: string; days: string; noExpiry: boolean } | null>(null);
  // 消す確認
  const [deleting, setDeleting] = useState<GroupView | null>(null);
  const [busy, setBusy] = useState(false);

  /** サーバーの既定の有効日数 (公開申請のグループの値) */
  const serverDays = groups?.find((g) => g.fixed)?.validityDays ?? 30;

  const create = () =>
    run(async () => {
      const name = newName.trim();
      const validityDays = newNoExpiry ? null : newDays.trim() === '' ? serverDays : Number(newDays);
      setGroups(await unwrap(bridge.createGroup(name, validityDays)));
      setNewName('');
      setNewDays('');
      setNewNoExpiry(false);
      return `グループ「${name}」を作りました`;
    });

  const save = () =>
    run(async () => {
      if (!editing) return;
      const name = editing.name.trim();
      const validityDays = editing.noExpiry ? null : Number(editing.days);
      setGroups(await unwrap(bridge.updateGroup(editing.id, { name, validityDays })));
      setEditing(null);
      return `グループ「${name}」を直しました`;
    });

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    setBusy(true);
    try {
      await run(async () => {
        setGroups(await unwrap(bridge.deleteGroup(target.id)));
        return `グループ「${target.name}」を消しました`;
      });
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <>
      <p className="lead">
        グループは、講習会や大会などの単位です。「有効日数」は、一括発行と期限の延長のときの既定になります。名前を直しても、コードは変わりません。
        メンバー (失効したコードも含む) がいるグループは消せないので、先に「参加者」の一覧で、ほかのグループへ移してください。
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      <Card title="グループを作る">
        <div className="inline">
          <label>
            名前{' '}
            <input className="input" maxLength={20} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例: 舞鶴 11 月の講習会" aria-label="新しいグループの名前" />
          </label>
          <label>
            有効日数{' '}
            <input
              className="input input--short"
              type="number"
              min={1}
              max={3000}
              value={newDays}
              disabled={newNoExpiry}
              placeholder={String(serverDays)}
              onChange={(e) => setNewDays(e.target.value)}
              aria-label="有効日数"
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={newNoExpiry} onChange={(e) => setNewNoExpiry(e.target.checked)} /> 期限なし
          </label>
          <button type="button" className="btn btn--primary" disabled={newName.trim() === ''} onClick={() => void create()}>
            作る
          </button>
        </div>
        <p className="muted small">有効日数を空にすると、サーバーの既定 ({serverDays} 日) になります。</p>
      </Card>

      <div className="toolbar">
        <span className="muted small">{groups === null ? '' : `${groups.length} グループ`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>
      {groups === null ? null : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>名前</th>
                <th>有効日数 (既定)</th>
                <th>有効 / 全体</th>
                <th>作成</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const e = editing?.id === g.id ? editing : null;
                return (
                  <tr key={g.id}>
                    <td>
                      {e ? (
                        <input className="input" maxLength={20} value={e.name} autoFocus onChange={(ev) => setEditing({ ...e, name: ev.target.value })} aria-label="グループの名前" />
                      ) : (
                        <>
                          {g.name}
                          {g.fixed ? <span className="muted small"> (固定)</span> : null}
                        </>
                      )}
                    </td>
                    <td>
                      {e ? (
                        <div className="inline">
                          <input className="input input--short" type="number" min={1} max={3000} value={e.days} disabled={e.noExpiry} onChange={(ev) => setEditing({ ...e, days: ev.target.value })} aria-label="有効日数" />
                          <label className="check">
                            <input type="checkbox" checked={e.noExpiry} onChange={(ev) => setEditing({ ...e, noExpiry: ev.target.checked })} /> 期限なし
                          </label>
                        </div>
                      ) : (
                        <>
                          {daysText(g.validityDays)}
                          {g.fixed ? <span className="muted small"> (サーバーの設定)</span> : null}
                        </>
                      )}
                    </td>
                    <td>
                      {g.active} / {g.total}
                    </td>
                    <td>{g.fixed ? '—' : dateTime(g.createdAt)}</td>
                    <td>
                      <div className="inline">
                        {e ? (
                          <>
                            <button type="button" className="btn btn--primary" disabled={e.name.trim() === '' || (!e.noExpiry && e.days.trim() === '')} onClick={() => void save()}>
                              保存
                            </button>
                            <button type="button" className="btn" onClick={() => setEditing(null)}>
                              やめる
                            </button>
                          </>
                        ) : (
                          <>
                            {onShowMembers ? (
                              <button type="button" className="btn" disabled={g.total === 0} title={g.total === 0 ? 'メンバーがいません' : undefined} onClick={() => onShowMembers(g.id)}>
                                一覧で見る
                              </button>
                            ) : null}
                            {g.fixed ? null : (
                              <>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => setEditing({ id: g.id, name: g.name, days: g.validityDays === null ? '' : String(g.validityDays), noExpiry: g.validityDays === null })}
                                >
                                  直す
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--danger"
                                  disabled={g.total > 0}
                                  title={g.total > 0 ? 'メンバーがいます。先に、別のグループへ移してください' : undefined}
                                  onClick={() => setDeleting(g)}
                                >
                                  消す
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {deleting ? (
        <ConfirmDialog title={`グループ「${deleting.name}」を消しますか？`} confirmLabel="消す" level="danger" busy={busy} onConfirm={() => void remove()} onCancel={() => setDeleting(null)}>
          <p>メンバーのいないグループです。消しても、コードやプログラムには影響しません。</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
