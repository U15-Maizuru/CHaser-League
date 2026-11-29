import { ActionMessages } from '../../components/ActionMessages';
import { BackupSettingsForm } from '../../components/BackupSettingsForm';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import { bytesText, dateTime } from '../../format';
import { useAction, useRemote } from '../../hooks';
import { useConfirm } from '../../components/ConfirmProvider';

/** この PC (管理アプリ) が取るバックアップと、そこからの復元 */
function LocalBackups() {
  const confirm = useConfirm();
  const { error, message, run } = useAction();
  const status = useRemote(async () => ({ ok: true as const, value: await bridge.backupStatus() }), [], 30_000);
  const s = status.value;

  const restore = (name: string) =>
    void run(async () => {
      const p = await unwrap(bridge.previewRestore(name));
      const m = p.summary;
      const detail = `作成: ${dateTime(m.createdAt)} / 提出 ${m.submissions} 件・申請 ${m.applications} 件${m.includesPairs ? `・棋譜 ${m.pairs} 件` : ' (棋譜なし)'}`;
      if (!(await confirm({ title: 'このバックアップから戻しますか？', message: `サーバーのデータを、このバックアップの状態に置き換えます。\n${detail}\n\nこのバックアップより新しい提出・対戦の結果・申請は、なくなります (戻す前の状態も、PC にバックアップしてから戻します)。進行中の Blockly CHaser の対戦は中断されます。戻しますか？`, confirmLabel: '戻す', level: 'danger' })))
        return;
      await unwrap(bridge.restoreBackup(name));
      status.reload();
      return '戻しました。サーバーが、戻したデータを読み直しています。数秒たってから、画面を読み直して確かめてください';
    });

  return (
    <>
      <ActionMessages error={error} message={message ?? (status.error ? `読み込めませんでした: ${status.error}` : null)} />
      <Card title="この PC にあるバックアップ" description="管理アプリが開いている間 (タスクトレイに残っている間も)、自動で取ります。「戻す」は、サーバーのデータを、そのバックアップの状態に置き換えます。">
        <div className="toolbar">
          <button
            type="button"
            className="btn"
            onClick={() =>
              void run(async () => {
                await unwrap(bridge.backupNow());
                status.reload();
                return 'バックアップを取りました';
              })
            }
          >
            今すぐ取る
          </button>
          <button
            type="button"
            className="btn"
            title="USB メモリなどに、1 つ保存します"
            onClick={() =>
              void run(async () => {
                const saved = await unwrap(bridge.saveBackup());
                return saved ? `保存しました: ${saved.path} (ニックネームなどが入っています。共有しないでください)` : undefined;
              })
            }
          >
            別の場所に保存…
          </button>
          <button type="button" className="btn toolbar__end" onClick={() => void bridge.openBackupDir()}>
            フォルダを開く
          </button>
        </div>
        {s?.lastError ? <p className="notice notice--error">直近の自動バックアップに失敗しました: {s.lastError}</p> : null}
        {s && s.files.length === 0 ? (
          <p className="muted">まだありません。「今すぐ取る」で取れます。</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>取った時刻</th>
                <th>大きさ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(s?.files ?? []).map((f) => (
                <tr key={f.name}>
                  <td>{dateTime(f.at)}</td>
                  <td>{bytesText(f.bytes)}</td>
                  <td>
                    <button type="button" className="btn btn--danger" onClick={() => restore(f.name)}>
                      戻す
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small note">
          保存先: <code>{s?.dir ?? '…'}</code>
          <br />
          「別の場所に保存」したもの (USB メモリなど) は、このフォルダに入れると、上の一覧に出て、戻せます。
        </p>
      </Card>

      <Card title="自動で取る設定" description="サーバーのデータが空になっていたら (ディスクが消えたときなど)、最新のバックアップから自動で戻すこともできます。">
        <BackupSettingsForm
          value={s ? { hours: s.hours, keep: s.keep, autoRestore: s.autoRestore } : null}
          onSave={(v) =>
            run(async () => {
              await unwrap(bridge.setBackupSettings(v));
              status.reload();
              return '保存しました';
            })
          }
        />
      </Card>
    </>
  );
}

/** データ: サーバーのデータのバックアップと復元 (この PC に取る) */
export function DataSection() {
  return (
    <>
      <p className="lead">
        サーバーのデータ (提出されたプログラム・レーティング・申請・台帳・設定) を、丸ごと取っておきます。ニックネームとプログラムが入るので、共有しないでください。
      </p>
      <LocalBackups />
    </>
  );
}
