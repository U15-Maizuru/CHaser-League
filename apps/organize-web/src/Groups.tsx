// 担当の講座 (グループ) の一覧と、新しい講座を作る。

import { useState, type ReactNode } from 'react';
import { GroupForm } from './GroupForm';
import { api, type OrganizerMeView } from './api';
import { jstDate, sortGroups } from './logic';
import { ErrorBox, useAction } from './ui';

export function Groups({ me, onOpen, onChanged }: { me: OrganizerMeView; onOpen: (id: number) => void; onChanged: () => Promise<void> }): ReactNode {
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  return (
    <>
      {notice ? <p className="card">{notice}</p> : null}
      {creating ? (
        <section className="card">
          <h2>新しい講座</h2>
          <p className="muted small">
            {me.settings.freeGroups ? '作ると、すぐに参加コードを発行できます (管理者に知らせが届きます)。' : '作ると、管理者の承認を待ちます。承認されると、参加コードを発行できます。'}
          </p>
          <GroupForm
            busy={busy}
            submitLabel="作る"
            onCancel={() => setCreating(false)}
            onSubmit={(input) =>
              void run(async () => {
                const r = await api.createGroup(input);
                setCreating(false);
                setNotice(r.pending ? `「${r.group.name}」を作りました。管理者の承認を待っています。` : `「${r.group.name}」を作りました。`);
                await onChanged();
              })
            }
          />
          <ErrorBox message={error} />
        </section>
      ) : null}
      <section className="card">
        {/* 講座が増えても見えるように、作るボタンは見出しの横に置く */}
        <div className="card-head">
          <h2>担当の講座</h2>
          {creating ? null : (
            <button type="button" className="btn small primary" onClick={() => (setCreating(true), setNotice(null))}>
              新しい講座
            </button>
          )}
        </div>
        {me.groups.length === 0 ? (
          <p className="muted">講座はありません。「新しい講座」から作ってください。</p>
        ) : (
          <p className="muted small">講座を押すと、参加コードの発行・参加者への対応・講座の設定ができます。</p>
        )}
        <ul className="group-list">
          {sortGroups(me.groups).map((g) => (
            <li key={g.id}>
              <button type="button" className="group-card" onClick={() => onOpen(g.id)}>
                <span className="name">{g.name}</span>
                <span className="badges">
                  {g.pending ? <span className="badge">管理者の承認待ち</span> : null}
                  {g.nameRequests > 0 ? <span className="badge bad">名前の申請 {g.nameRequests} 件</span> : null}
                </span>
                <span className="muted small meta">
                  <span>
                    参加者 {g.members} 人 (有効 {g.activeMembers} 人)
                  </span>
                  <span>コードの期限: {g.validityDays === null ? 'なし' : `発行から ${g.validityDays} 日`}</span>
                  <span>{jstDate(g.createdAt)} に作成</span>
                </span>
                <span className="open" aria-hidden="true">
                  開く ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
