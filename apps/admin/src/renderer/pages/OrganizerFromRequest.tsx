import { useState } from 'react';
import type { GroupView, OrganizerCodeView } from '../../shared/ipc';
import { useConfirm } from '../components/ConfirmProvider';
import { bridge, errorText, unwrap } from '../bridge';
import { CodePanel } from './organizers/CodePanel';

/**
 * 依頼ファイルから発行したあとで、依頼した人を主催者にする (docs/league/organizer.md)。
 * 次の講座から、その人が自分で発行・対応できるように。発行したグループを、そのまま担当にする
 */
export function OrganizerFromRequest({ name, group, serverUrl }: { name: string; group: GroupView | null; serverUrl: string }) {
  const confirm = useConfirm();
  const [code, setCode] = useState<OrganizerCodeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  if (code) return <CodePanel code={code} name={name} serverUrl={serverUrl} onClose={() => setClosed(true)} />;

  const make = async () => {
    const ok = await confirm({
      title: `${name} さんを主催者にしますか`,
      message: `主催者コードを出します。${name} さんは、パスキーを登録して、${group ? `グループ「${group.name}」の` : ''}発行・参加者の対応・名前の申請の承認を、自分でできるようになります。発行の上限 (50 人) などは、「グループ」→「主催者」で変えられます。`,
      confirmLabel: '主催者にする',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await unwrap(bridge.createOrganizer({ name, ...(group ? { groups: [group.id] } : {}) }));
      setCode(r.code);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card no-print">
      <p>
        次の講座から、{name} さんが、主催者の画面で自分で運用することもできます。
        <button type="button" className="btn" disabled={busy} onClick={() => void make()}>
          この人を主催者にする…
        </button>
      </p>
      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
