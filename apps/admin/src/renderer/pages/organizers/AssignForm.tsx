import { useState } from 'react';
import type { GroupView, OrganizerAdminView, OrganizersView } from '../../../shared/ipc';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import type { useAction } from '../../hooks';

/** 主催者にグループを追加する */
export function AssignForm({ o, groups, onDone, onCancel, run }: { o: OrganizerAdminView; groups: GroupView[]; onDone: (v: OrganizersView) => void; onCancel: () => void; run: ReturnType<typeof useAction>['run'] }) {
  const choices = groups.filter((g) => !g.fixed && !o.groups.some((x) => x.id === g.id));
  const [group, setGroup] = useState(choices[0]?.id ?? 0);
  return (
    <Card title={`「${o.name}」にグループを追加`}>
      {choices.length === 0 ? (
        <p className="muted">追加できるグループがありません</p>
      ) : (
        <div className="inline">
          <select className="input" value={group} onChange={(e) => setGroup(Number(e.target.value))} aria-label="追加するグループ">
            {choices.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.organizer ? ` (いまは ${g.organizer.name})` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() =>
              void run(async () => {
                onDone(await unwrap(bridge.assignOrganizerGroup(o.id, group)));
                return `「${o.name}」に、グループ「${choices.find((g) => g.id === group)?.name ?? ''}」を追加しました`;
              })
            }
          >
            追加する
          </button>
        </div>
      )}
      <div className="inline">
        <button type="button" className="btn" onClick={onCancel}>
          閉じる
        </button>
      </div>
    </Card>
  );
}
