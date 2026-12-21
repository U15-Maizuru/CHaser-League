import { ActionMessages } from '../components/ActionMessages';
import { useConfirm } from '../components/ConfirmProvider';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';

/**
 * 講座の承認 (確認待ち): 「グループを自由に作れる」でない主催者が作ったグループ。承認するまで、発行できない。
 * 見送るときは、グループを消す (承認待ちのグループには、まだ人がいない)
 */
export function PendingGroupsPage({ onChanged }: { onChanged: () => void }) {
  const { value, setValue, error: loadError } = useRemote(() => bridge.organizers(), []);
  const { error, message, run } = useAction();
  const confirm = useConfirm();
  const rows = (value?.organizers ?? []).filter((o) => o.state === 'active').flatMap((o) => o.pendingGroups.map((g) => ({ o, g })));
  return (
    <>
      <ActionMessages error={error ?? loadError} message={message} />
      <p className="lead">主催者が作ったグループです。承認すると、主催者がコードを発行できるようになります。</p>
      {value === null ? (
        <p className="muted">読み込み中…</p>
      ) : rows.length === 0 ? (
        <p className="muted">承認を待っている講座はありません</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>グループ</th>
                <th>主催者</th>
                <th>有効 / 上限</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ o, g }) => (
                <tr key={g.id}>
                  <td>{g.name}</td>
                  <td>{o.name}</td>
                  <td>
                    {o.activeCount} / {o.settings.issueCap}
                  </td>
                  <td>
                    <div className="inline inline--nowrap">
                      <button
                        type="button"
                        className="btn btn--primary"
                        onClick={() =>
                          void run(async () => {
                            setValue(await unwrap(bridge.approveOrganizerGroup(g.id)));
                            onChanged();
                            return `「${o.name}」の講座「${g.name}」を承認しました`;
                          })
                        }
                      >
                        承認
                      </button>
                      <button
                        type="button"
                        className="btn btn--warn"
                        onClick={() =>
                          void (async () => {
                            const ok = await confirm({
                              title: `講座「${g.name}」を見送りますか`,
                              message: 'グループを消します。主催者は、もう一度作り直せます (理由は、主催者に別に伝えてください)。',
                              confirmLabel: '見送る (消す)',
                              level: 'warn',
                            });
                            if (!ok) return;
                            void run(async () => {
                              await unwrap(bridge.deleteGroup(g.id));
                              setValue(await unwrap(bridge.organizers()));
                              onChanged();
                              return `講座「${g.name}」を見送りました`;
                            });
                          })()
                        }
                      >
                        見送る…
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
