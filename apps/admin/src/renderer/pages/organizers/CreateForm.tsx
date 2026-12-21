import { useState } from 'react';
import type { GroupView, OrganizerCodeView, OrganizersView } from '../../../shared/ipc';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import type { useAction } from '../../hooks';
import { readLimits } from './text';

/** 主催者を作る */
export function CreateForm({
  groups,
  hasSelf,
  onCreated,
  run,
}: {
  groups: GroupView[];
  hasSelf: boolean;
  onCreated: (r: OrganizersView & { code: OrganizerCodeView }, name: string) => void;
  run: ReturnType<typeof useAction>['run'];
}) {
  const [name, setName] = useState('');
  const [cap, setCap] = useState('50');
  const [free, setFree] = useState(false);
  const [term, setTerm] = useState('90');
  const [self, setSelf] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const choices = groups.filter((g) => !g.fixed);

  const submit = () =>
    void run(async () => {
      const { termDays, issueCap } = readLimits(term, cap);
      const r = await unwrap(
        bridge.createOrganizer({
          name: name.trim(),
          settings: { issueCap, freeGroups: free },
          ...(termDays !== undefined ? { termDays } : {}),
          ...(self ? { self: true } : {}),
          ...(picked.length > 0 ? { groups: picked } : {}),
        }),
      );
      onCreated(r, name.trim());
      setName('');
      setPicked([]);
      setSelf(false);
      return `主催者「${name.trim()}」を作りました`;
    });

  return (
    <Card title="主催者を作る" description="講習会の主催者が、自分のグループの発行・参加者の対応・名前の申請の承認を、自分で行えるようにします。主催者は、主催者コードでパスキーを登録して、/organize の画面を使います。">
      <label className="field">
        <span>名前 (主催者の画面と、記録に出ます)</span>
        <input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="例: 舞鶴プログラミング教室" />
      </label>
      <div className="inline">
        <label>
          発行の上限 <input className="input input--short" type="number" min={0} max={5000} value={cap} onChange={(e) => setCap(e.target.value)} aria-label="発行の上限 (人)" /> 人
        </label>
        <label>
          資格の期限: 今日から <input className="input input--short" type="number" min={1} max={3650} value={term} onChange={(e) => setTerm(e.target.value)} aria-label="資格の期限 (日)" /> 日
        </label>
        <label className="check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> グループを自由に作れる (オフなら、作ったグループは承認を待つ)
        </label>
      </div>
      {choices.length > 0 ? (
        <details className="fold">
          <summary>管理者が作ったグループを追加 (なくてよい{picked.length > 0 ? `。${picked.length} 個を選んでいます` : ''})</summary>
          <p className="muted small">主催者は、自分の画面で講座 (グループ) を作れます。ここで選ぶのは、管理者が作ったグループを、この主催者の受け持ちにするときだけです。</p>
          <div className="inline">
            {choices.map((g) => (
              <label key={g.id} className="check">
                <input type="checkbox" checked={picked.includes(g.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, g.id] : picked.filter((x) => x !== g.id))} /> {g.name}
                {g.organizer ? <span className="muted small"> (いまは {g.organizer.name})</span> : null}
              </label>
            ))}
          </div>
          <p className="muted small">ほかの主催者のグループを選ぶと、こちらに移ります。一般参加のグループは、追加できません。</p>
        </details>
      ) : null}
      {!hasSelf ? (
        <label className="check">
          <input type="checkbox" checked={self} onChange={(e) => setSelf(e.target.checked)} /> 自分 (管理者) を主催者にする (外出先から、自分の講座を主催者の画面で回すとき)
        </label>
      ) : null}
      <div className="inline">
        <button type="button" className="btn btn--primary" disabled={name.trim() === ''} onClick={submit}>
          作って、主催者コードを出す
        </button>
      </div>
    </Card>
  );
}
