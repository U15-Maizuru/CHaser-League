// 名前の申請 (参加者のタブのいちばん上)。承認・直して承認・却下

import { useState, type ReactNode } from 'react';
import { api, type OrganizerPersonView } from '../api';
import { Confirm, ErrorBox, useAction } from '../ui';

export function NameRequests({ people, onChanged }: { people: OrganizerPersonView[]; onChanged: () => Promise<void> }): ReactNode {
  const pending = people.filter((p) => p.nameRequest);
  const [target, setTarget] = useState<{ person: OrganizerPersonView; mode: 'fix' | 'reject' } | null>(null);
  const [text, setText] = useState('');
  const { busy, error, run, clear } = useAction();
  if (pending.length === 0) return null;
  return (
    <section className="card card--warn">
      <h2>名前の申請 ({pending.length} 件)</h2>
      <p className="muted small">本名らしい名前・ふさわしくない名前は、却下するか、直して承認してください。却下の理由は、本人に見えます。</p>
      <ul className="list">
        {pending.map((p) => (
          <li key={p.serial} className="item item--actions">
            <span className="grow">
              <span className="name">{p.nameRequest!.nickname}</span>
              <span className="muted small line">
                ← {p.provisional ? `仮ID ${p.nickname}` : p.nickname} ({p.codename}) ・ <span className="nowrap">{p.nameRequest!.renameCount + 1} 回目</span>
              </span>
              {/* 警告は、名前と混ざらないように 1 行ずつ */}
              {p.nameRequest!.warnings.map((w) => (
                <span key={w} className="warn small line">
                  ⚠ {w}
                </span>
              ))}
            </span>
            <button type="button" className="btn small primary" disabled={busy} onClick={() => void run(async () => (await api.approveName(p.serial), await onChanged()))}>
              承認
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => (clear(), setText(p.nameRequest!.nickname), setTarget({ person: p, mode: 'fix' }))}>
              直して承認
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => (clear(), setText(''), setTarget({ person: p, mode: 'reject' }))}>
              却下
            </button>
          </li>
        ))}
      </ul>
      <ErrorBox message={target ? null : error} />
      {target ? (
        <Confirm
          title={target.mode === 'fix' ? '直して承認する' : '却下する'}
          message={
            <label className="field">
              {target.mode === 'fix' ? 'ニックネーム' : '理由 (本人に見えます。100 文字まで。空でもよい)'}
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={target.mode === 'fix' ? 30 : 100} />
            </label>
          }
          okLabel={target.mode === 'fix' ? '承認する' : '却下する'}
          busy={busy}
          error={error}
          onClose={() => setTarget(null)}
          onOk={() =>
            void run(async () => {
              if (target.mode === 'fix') await api.approveName(target.person.serial, text);
              else await api.rejectName(target.person.serial, text);
              setTarget(null);
              await onChanged();
            })
          }
        />
      ) : null}
    </section>
  );
}
