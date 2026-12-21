// 参加コードの発行と、発行したコードの印刷・CSV。コードが出るので、確かめ直しのあとで (withStepUp)

import { useState, type ReactNode } from 'react';
import { api, withStepUp, type OrganizerGroupView, type OrganizerMeView } from '../api';
import { codesCsv, parseLabels } from '../logic';
import { Confirm, ErrorBox, useAction } from '../ui';
import type { Card } from './card';

export function Issue({ me, group, onIssued, onPrint }: { me: OrganizerMeView; group: OrganizerGroupView; onIssued: () => Promise<void>; onPrint: (cards: Card[]) => void }): ReactNode {
  const [text, setText] = useState('');
  const [provisional, setProvisional] = useState(true);
  const [issued, setIssued] = useState<Card[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [csvAsk, setCsvAsk] = useState(false);
  const { busy, error, run } = useAction();
  const labels = parseLabels(text);
  const room = Math.max(0, me.settings.issueCap - me.activeCount);
  return (
    <>
      {/* 発行の結果は、次にすること (印刷) なので、入力の上に出す */}
      {issued ? (
        <section className="card issued">
          <h2>発行した参加コード</h2>
          <p>{issued.length} 人に発行しました。カードを印刷して配ってください (コードは、この画面を閉じると消えます。あとからも「コードを見る」で出せます)。</p>
          {warnings.map((w) => (
            <p key={w} className="warn small">
              ⚠ {w}
            </p>
          ))}
          <div className="row">
            <button type="button" className="btn primary" onClick={() => onPrint(issued)}>
              カードを印刷
            </button>
            <button type="button" className="btn" onClick={() => setCsvAsk(true)}>
              CSV に保存
            </button>
            <button type="button" className="btn" onClick={() => setIssued(null)}>
              閉じる
            </button>
          </div>
        </section>
      ) : null}
      <section className="card">
        <h2>参加コードを発行する</h2>
        <p className="muted small">
          1 行に 1 人。仮ID (例: A01, A02…) で発行すると、参加者が自分でニックネームを申し込み、ここで承認します。あと {room} 人まで発行できます。期限: 発行した日から{' '}
          {group.validityDays === null ? '期限なし' : `${group.validityDays} 日`}
          {group.expiryLocked ? ' (管理者が決めています)' : ''}
        </p>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'A01\nA02\nA03'} />
        <label className="check">
          <input type="checkbox" checked={provisional} onChange={(e) => setProvisional(e.target.checked)} /> 仮IDとして発行する (名前は、あとで本人が申し込む)
        </label>
        <div className="row">
          <button
            type="button"
            className="btn primary"
            disabled={busy || labels.length === 0}
            onClick={() =>
              void run(async () => {
                const r = await withStepUp(() => api.issue({ group: group.id, labels, provisional }));
                setIssued(
                  r.entries.map((e) => ({
                    serial: e.serial,
                    nickname: e.nickname,
                    code: e.code,
                    expiresAt: e.expiresAt,
                  })),
                );
                setWarnings(r.warnings.map((w) => `${w.index} 人目「${w.nickname}」: ${w.message}`));
                setText('');
                await onIssued();
              })
            }
          >
            {labels.length} 人を発行する
          </button>
        </div>
        <ErrorBox message={error} />
        {csvAsk && issued ? (
          <Confirm
            title="CSV に保存しますか"
            message="CSV には参加コードが入ります。保存したファイルは、共用のパソコンに残さず、使い終わったら消してください。"
            okLabel="保存する"
            onClose={() => setCsvAsk(false)}
            onOk={() => {
              saveText(`${group.name}-参加コード.csv`, codesCsv(issued));
              setCsvAsk(false);
            }}
          />
        ) : null}
      </section>
    </>
  );
}

export function saveText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
