import { useState } from 'react';
import type { OrganizerAdminView, OrganizersView } from '../../../shared/ipc';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import { dateTime } from '../../format';
import type { useAction } from '../../hooks';
import { readLimits } from './text';

/** 主催者の設定を直す */
export function EditForm({ o, onDone, onCancel, run }: { o: OrganizerAdminView; onDone: (v: OrganizersView) => void; onCancel: () => void; run: ReturnType<typeof useAction>['run'] }) {
  const [name, setName] = useState(o.name);
  const [cap, setCap] = useState(String(o.settings.issueCap));
  const [free, setFree] = useState(o.settings.freeGroups);
  const [term, setTerm] = useState('');
  const [keep, setKeep] = useState(o.keepInAdminQueue);
  const save = () =>
    void run(async () => {
      const { termDays, issueCap } = readLimits(term, cap);
      const v = await unwrap(
        bridge.updateOrganizer(o.id, {
          ...(name.trim() !== o.name ? { name: name.trim() } : {}),
          settings: { issueCap, freeGroups: free },
          ...(termDays !== undefined ? { termDays } : {}),
          ...(o.self ? { keepInAdminQueue: keep } : {}),
        }),
      );
      onDone(v);
      return `「${name.trim()}」の設定を変えました`;
    });
  return (
    <Card title={`「${o.name}」の設定`}>
      <label className="field">
        <span>名前</span>
        <input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="inline">
        <label>
          発行の上限 <input className="input input--short" type="number" min={0} max={5000} value={cap} onChange={(e) => setCap(e.target.value)} aria-label="発行の上限 (人)" /> 人
        </label>
        <label>
          資格の期限: 今日から <input className="input input--short" type="number" min={1} max={3650} value={term} placeholder="そのまま" onChange={(e) => setTerm(e.target.value)} aria-label="資格の期限 (日)" /> 日
        </label>
        <label className="check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> グループを自由に作れる
        </label>
        {o.self ? (
          <label className="check">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> 名前の申請を、確認待ちにも残す
          </label>
        ) : null}
      </div>
      <p className="muted small">
        いまの資格の期限: {dateTime(o.expiresAt)}
        。上限は、有効なコードの人だけを数えます (期限切れ・停止中は数えません。いま {o.activeCount} 人)。
      </p>
      <div className="inline">
        <button type="button" className="btn btn--primary" disabled={name.trim() === ''} onClick={save}>
          保存
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          やめる
        </button>
      </div>
    </Card>
  );
}
