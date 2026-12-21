// 講座の設定 (見る・変える・全員のログインを解除・消す)

import { useState, type ReactNode } from 'react';
import { GroupForm } from '../GroupForm';
import { api, type OrganizerGroupView, type OrganizerPersonView } from '../api';
import { loginKeepText } from '../logic';
import { Confirm, ErrorBox, useAction } from '../ui';

export function Settings({ group, people, onChanged, onDeleted }: { group: OrganizerGroupView; people: readonly OrganizerPersonView[]; onChanged: () => Promise<void>; onDeleted: () => void }): ReactNode {
  const [editing, setEditing] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [askLogout, setAskLogout] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  return (
    <section className="card">
      {editing ? (
        <GroupForm
          initial={group}
          people={people}
          busy={busy}
          submitLabel="保存する"
          onCancel={() => setEditing(false)}
          onSubmit={(input) =>
            void run(async () => {
              const { validityDays, ...rest } = input;
              await api.updateGroup(group.id, group.expiryLocked ? rest : { ...rest, validityDays });
              setEditing(false);
              setMessage('保存しました。順位表や名前の見え方は、すぐに変わります。');
              await onChanged();
            })
          }
        />
      ) : (
        <>
          <dl className="kv">
            <dt>参加コードの期限</dt>
            <dd>
              {group.validityDays === null ? '期限なし' : `発行した日から ${group.validityDays} 日`}
              {group.expiryLocked ? ' (管理者が決めています)' : ''}
            </dd>
            <dt>ログインを残す長さ</dt>
            <dd>{loginKeepText(group.loginKeep)}</dd>
            <dt>講座の中の順位</dt>
            <dd>{group.showRanking ? '見せる' : '見せない'}</dd>
            <dt>ニックネーム</dt>
            <dd>{group.allowNickname ? '申し込める' : '呼び名だけ'}</dd>
            <dt>代表の候補の数</dt>
            <dd>{group.candidates ?? '決めない'}</dd>
          </dl>
          <div className="actions">
            <button type="button" className="btn small" onClick={() => (setEditing(true), setMessage(null))}>
              名前と設定を変える
            </button>
            {!group.pending ? (
              <button type="button" className="btn small" onClick={() => setAskLogout(true)}>
                全員のログインを解除
              </button>
            ) : null}
            {group.members === 0 ? (
              <button type="button" className="btn small danger" onClick={() => setAskDelete(true)}>
                講座を消す
              </button>
            ) : null}
          </div>
        </>
      )}
      {message ? <p className="ok">{message}</p> : null}
      <ErrorBox message={askDelete || askLogout ? null : error} />
      {askLogout ? (
        <Confirm
          title="全員のログインを解除しますか"
          message="講座の終わりに。参加者は、参加コードでもう一度ログインできます。"
          okLabel="ログインを解除"
          busy={busy}
          error={error}
          onClose={() => setAskLogout(false)}
          onOk={() => void run(async () => (await api.logoutGroup(group.id), setAskLogout(false), setMessage('全員のログインを解除しました')))}
        />
      ) : null}
      {askDelete ? (
        <Confirm
          title={`「${group.name}」を消しますか`}
          message="参加コードを発行していない講座だけ消せます。"
          okLabel="消す"
          danger
          busy={busy}
          error={error}
          onClose={() => setAskDelete(false)}
          onOk={() => void run(async () => (await api.deleteGroup(group.id), await onChanged(), onDeleted()))}
        />
      ) : null}
    </section>
  );
}
