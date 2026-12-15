import type { AgentView } from '../../../shared/ipc';
import { ActionMessages } from '../../components/ActionMessages';
import { BackupSettingsForm } from '../../components/BackupSettingsForm';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import { bytesText, dateTime } from '../../format';
import { useAction, useRemote } from '../../hooks';
import { useConfirm } from '../../components/ConfirmProvider';

/** 管理アプリで、まだ決めていないときに、保守プログラムが使う設定 (保守プログラムの DEFAULT_WATCH と合わせる) */
const DEFAULTS = { hours: 6, keep: 30, autoRestore: true };

/**
 * A. 常設の PC で動く保守プログラムの、バックアップと設定。
 * バックアップは、保守プログラムの PC にある。ここでは、保守プログラムがサーバーに報告した一覧を見て、「戻して」と頼む
 * (保守プログラムが、次の報告のときに受け取って、戻す。管理アプリの PC と常設の PC は、直接つながらない)。
 * 保守プログラムの報告 (agent) は、どちらを最初に出すかを決めるために、親 (DataSection) が読む
 */
export function StationSection({ agent }: { agent: { value: AgentView | null; error: string | null; reload: () => Promise<void> } }) {
  const confirm = useConfirm();
  const { error, message, run } = useAction();
  const watch = useRemote(() => bridge.watchSettings(), []);
  const a = agent.value;
  const w = watch.value;

  const restore = (name: string) => {
    const b = a?.backups.find((x) => x.name === name);
    const detail = b?.summary
      ? `作成: ${dateTime(b.at)} / エントリー ${b.summary.submissions} 件・発行したコード ${b.summary.codes} 件${b.summary.includesPairs ? `・棋譜 ${b.summary.pairs} 件` : ' (棋譜なし)'}`
      : `作成: ${b ? dateTime(b.at) : ''}`;
    void run(async () => {
      if (
        !(await confirm({
          title: '常設の PC のバックアップから戻しますか？',
          message: `サーバーのデータを、常設の PC のこのバックアップの状態に置き換えます。\n${detail}\n\nこのバックアップより新しいエントリー・対戦の結果・申請は、なくなります (戻す前の状態は、サーバーに pre-restore.json として残ります)。進行中の Blockly CHaser の対戦は中断されます。戻しますか？`,
          confirmLabel: '戻す依頼を出す',
          level: 'danger',
        }))
      )
        return;
      await unwrap(bridge.requestAgentRestore(name));
      void agent.reload();
      return '戻す依頼を出しました。保守プログラムが、次の報告のときに受け取って戻します (1 分ほどかかります)。戻したら、画面を読み直して確かめてください';
    });
  };

  return (
    <>
      <ActionMessages error={error} message={message ?? (agent.error ? `読み込めませんでした: ${agent.error}` : null)} />
      <Card title="常設の PC にあるバックアップ" description="常設の PC の保守プログラムが取ります。管理アプリやこの PC を閉じていても、取られます。「戻す」は、保守プログラムに、戻す依頼を出します。">
        {a === null ? (
          <p>保守プログラムから、まだ報告がありません。常設の PC で保守プログラムを動かすと、ここに出ます (動かし方: docs/watcher.md)。</p>
        ) : (
          <>
            <p className="muted">
              保守プログラム: <strong>{a.agentId}</strong> / 最後の報告: {dateTime(a.lastSeenAt)}
            </p>
            {a.restoreRequest ? (
              <p className="notice notice--warn">
                「{dateTime(a.backups.find((b) => b.name === a.restoreRequest!.name)?.at ?? a.restoreRequest.requestedAt)}」のバックアップで戻す依頼を出しています。保守プログラムが、次の報告のときに戻します。
              </p>
            ) : null}
            {a.lastRestore ? (
              <p className={a.lastRestore.ok ? 'notice' : 'notice notice--error'}>
                最後に戻した依頼: {a.lastRestore.ok ? '成功' : '失敗'} ({dateTime(a.lastRestore.at)}) {a.lastRestore.message}
              </p>
            ) : null}
            {a.backups.length === 0 ? (
              <p className="muted">まだバックアップがありません。設定の間隔が来ると、取られます。</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>取った時刻</th>
                    <th>大きさ</th>
                    <th>中身</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {a.backups.map((b) => (
                    <tr key={b.name}>
                      <td>{dateTime(b.at)}</td>
                      <td>{bytesText(b.bytes)}</td>
                      <td>{b.summary ? `エントリー ${b.summary.submissions} 件・コード ${b.summary.codes} 件${b.summary.includesPairs ? `・棋譜 ${b.summary.pairs} 件` : ''}` : '読めません'}</td>
                      <td>
                        <button type="button" className="btn btn--danger" disabled={a.restoreRequest !== null || !b.summary} onClick={() => restore(b.name)}>
                          戻す
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {a.notes.length > 0 ? (
              <details>
                <summary>保守プログラムからの記録 ({Math.min(a.notes.length, 8)} 件)</summary>
                <ul className="small details__body">
                  {a.notes.slice(0, 8).map((n, i) => (
                    <li key={`${n.at}-${i}`}>
                      {dateTime(n.at)} {n.message}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </Card>

      <Card title="自動で取る設定" description="保守プログラムが、次の確認のときに、この設定に切り替えます (常設の PC を触らずに変えられます)。">
        <BackupSettingsForm
          value={w ? { hours: w.backupHours, keep: w.backupKeep, autoRestore: w.autoRestore } : watch.loaded ? DEFAULTS : null}
          note={w === null && watch.loaded ? <p className="muted small">まだ決めていません。いまは、既定 (6 時間ごと・30 個・自動で戻す) で動きます。</p> : null}
          onSave={(v) =>
            run(async () => {
              await unwrap(bridge.setWatchSettings({ backupHours: v.hours, backupKeep: v.keep, autoRestore: v.autoRestore }));
              watch.reload();
              return '保存しました';
            })
          }
        />
      </Card>
    </>
  );
}
