import { useState } from 'react';
import type { OrganizerAdminView, OrganizerAuditEntry, OrganizerCodeView, OrganizersView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { useConfirm } from '../components/ConfirmProvider';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';
import { AssignForm } from './organizers/AssignForm';
import { AuditCard } from './organizers/AuditCard';
import { CodePanel } from './organizers/CodePanel';
import { CreateForm } from './organizers/CreateForm';
import { EditForm } from './organizers/EditForm';
import { OrganizerTable, type OrganizerHandlers } from './organizers/OrganizerTable';

/**
 * 主催者: 講習会の主催者が、自分のグループを自分で回せるようにする (docs/league/organizer.md)。
 * 作る (主催者コードを出す)・設定・グループの追加と取り外し・停止・消す・操作の記録
 */
export function OrganizersPage({ serverUrl }: { serverUrl: string }) {
  const { value, setValue, error: loadError, reload } = useRemote(() => bridge.organizers(), [], 60_000);
  const groupsRemote = useRemote(() => bridge.groups(), []);
  const { error, message, run } = useAction();
  const confirm = useConfirm();
  const [shown, setShown] = useState<{ code: OrganizerCodeView; name: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [auditOf, setAuditOf] = useState<{ id: string; entries: OrganizerAuditEntry[] } | null>(null);

  const organizers = value?.organizers ?? [];
  const groups = groupsRemote.value ?? [];
  const byId = (id: string | null) => organizers.find((o) => o.id === id) ?? null;
  const updated = (v: OrganizersView) => {
    setValue(v);
    void groupsRemote.reload();
  };

  const act = async (o: OrganizerAdminView, action: 'stop' | 'resume' | 'delete') => {
    if (action !== 'resume') {
      const ok = await confirm(
        action === 'stop'
          ? {
              title: `「${o.name}」を停止しますか`,
              message:
                '停止すると、その主催者はすぐにログアウトされ、主催者の画面を使えなくなります。通知の登録も消えます。その主催者のグループと参加者は、そのまま残ります (名前の申請は、確認待ちに戻ります)。あとで再開できます。',
              confirmLabel: '停止する',
              level: 'warn',
            }
          : {
              title: `「${o.name}」を消しますか`,
              message: '主催者と、そのパスキー・通知の登録を消します。その主催者のグループと参加者は、そのまま残ります。元に戻せません (また主催者の画面を使うときは、作り直します)。',
              confirmLabel: '消す',
              level: 'danger',
            },
      );
      if (!ok) return;
    }
    void run(async () => {
      updated(await unwrap(bridge.organizerAction(o.id, action)));
      return action === 'stop' ? `「${o.name}」を停止しました` : action === 'resume' ? `「${o.name}」を再開しました` : `「${o.name}」を消しました`;
    });
  };

  const on: OrganizerHandlers = {
    edit: (o) => (setAssigning(null), setEditing(o.id)),
    assign: (o) => (setEditing(null), setAssigning(o.id)),
    unassign: (o, g) =>
      void run(async () => {
        updated(await unwrap(bridge.unassignOrganizerGroup(g.id)));
        return `「${o.name}」から、グループ「${g.name}」を外しました`;
      }),
    reissue: async (o) => {
      if (o.passkeys > 0) {
        const ok = await confirm({
          title: `「${o.name}」の主催者コードを出し直しますか`,
          message: '新しいパスキーを登録するためのコードを出します (機種変更でパスキーをなくしたときなど)。いまのパスキーは、そのまま使えます。前に出したコードは使えなくなります。',
          confirmLabel: '出し直す',
        });
        if (!ok) return;
      }
      void run(async () => {
        const r = await unwrap(bridge.reissueOrganizerCode(o.id));
        updated(r);
        setShown({ code: r.code, name: o.name });
        return `「${o.name}」の主催者コードを出し直しました`;
      });
    },
    audit: (o) =>
      void run(async () => {
        setAuditOf({ id: o.id, entries: await unwrap(bridge.organizerAudit(o.id)) });
      }),
    stop: (o) => void act(o, 'stop'),
    resume: (o) => void act(o, 'resume'),
    remove: (o) => void act(o, 'delete'),
  };

  const editingOrg = byId(editing);
  const assigningOrg = byId(assigning);

  return (
    <>
      <ActionMessages error={error ?? loadError} message={message} />
      {organizers.some((o) => o.state === 'held') ? (
        <Banner tone="warn">サーバーのデータを古いバックアップから戻したので、主催者を停止しています。バックアップのあとで停止した・消した主催者が混ざっていないか確かめて、続けてよい主催者は「再開」してください。</Banner>
      ) : null}
      {shown ? <CodePanel code={shown.code} name={shown.name} serverUrl={serverUrl} onClose={() => setShown(null)} /> : null}
      {editingOrg ? <EditForm key={editingOrg.id} o={editingOrg} run={run} onDone={(v) => (updated(v), setEditing(null))} onCancel={() => setEditing(null)} /> : null}
      {assigningOrg ? <AssignForm key={assigningOrg.id} o={assigningOrg} groups={groups} run={run} onDone={(v) => (updated(v), setAssigning(null))} onCancel={() => setAssigning(null)} /> : null}

      <div className="toolbar">
        <span className="muted small">{value === null ? '' : `${organizers.length} 人`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => (void reload(), void groupsRemote.reload())}>
          読み直す
        </button>
      </div>
      {value === null ? <p className="muted">読み込み中…</p> : organizers.length === 0 ? <p className="muted">主催者はいません</p> : <OrganizerTable organizers={organizers} on={on} />}

      <CreateForm
        groups={groups}
        hasSelf={organizers.some((o) => o.self)}
        run={run}
        onCreated={(r, name) => {
          updated(r);
          setShown({ code: r.code, name });
        }}
      />

      <AuditCard
        entries={value === null ? null : auditOf ? auditOf.entries : value.audit}
        only={auditOf?.id ?? null}
        nameOf={(id) => byId(id)?.name}
        onBack={() => setAuditOf(null)}
      />
    </>
  );
}
