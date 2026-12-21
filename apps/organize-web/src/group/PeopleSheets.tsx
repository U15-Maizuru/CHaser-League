// 参加者の一覧で、選んだ人への操作の板 (コードを見る・停止・期限・ログインを残す長さ・候補の数・移す・名前を直す)

import type { ReactNode } from 'react';
import type { OrganizerGroupView, OrganizerPersonView, PeopleOp } from '../api';
import { expiryText, loginKeepText } from '../logic';
import { Confirm } from '../ui';
import type { Card } from './card';

/** いま開いている板 */
export type Ask =
  | { kind: 'extend' }
  | { kind: 'stop' }
  | { kind: 'login-keep' }
  | { kind: 'candidates' }
  | { kind: 'move' }
  | { kind: 'rename'; person: OrganizerPersonView }
  | { kind: 'code'; card: Card };

/** 選んだ人への操作の、確かめと入力の板 (どれも「やめる / 決める」の形) */
export function AskSheet(p: {
  ask: Ask;
  count: number;
  group: OrganizerGroupView;
  others: readonly { id: number; name: string }[];
  value: string;
  setValue: (v: string) => void;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  op: (kind: PeopleOp, body: Record<string, unknown>, done: (n: number) => string) => Promise<unknown>;
  onPrint: (cards: Card[]) => void;
  onRename: (serial: number) => void;
}): ReactNode {
  const { ask, value, setValue } = p;
  const common = { busy: p.busy, error: p.error, onClose: p.onClose };
  switch (ask.kind) {
    case 'code':
      return (
        <Confirm
          {...common}
          title={`${ask.card.nickname} さんの参加コード`}
          message={
            <>
              <p className="big code">{ask.card.code}</p>
              <p className="muted small">期限: {expiryText(ask.card.expiresAt)}。見せ終わったら、閉じてください。</p>
            </>
          }
          cancelLabel="閉じる"
          okLabel="カードを印刷"
          onOk={() => (p.onPrint([ask.card]), p.onClose())}
        />
      );
    case 'stop':
      return (
        <Confirm
          {...common}
          title={`${p.count} 人のコードを停止しますか`}
          message="停止すると、すぐにログインできなくなります (カードをなくした・漏れたときに)。プログラムは消えません。「停止を解除」で戻せます。"
          okLabel="停止する"
          danger
          onOk={() => void p.op('stop', {}, (n) => `${n} 人のコードを停止しました`)}
        />
      );
    case 'extend':
      return (
        <Confirm
          {...common}
          title="期限を延ばす"
          message={
            <label className="field">
              今日から何日 (空にすると、講座の既定 {p.group.validityDays === null ? '期限なし' : `${p.group.validityDays} 日`})
              <input className="short" value={value} onChange={(e) => setValue(e.target.value)} inputMode="numeric" />
            </label>
          }
          okLabel="延ばす"
          okDisabled={!/^\d{0,4}$/.test(value.trim())}
          onOk={() => void p.op('extend', value.trim() === '' ? {} : { days: Number(value) }, (n) => `${n} 人の期限を延ばしました`)}
        />
      );
    case 'login-keep':
      return (
        <Confirm
          {...common}
          title="ログインを残す長さ (この人たちだけ)"
          message={
            <select value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">決めない (講座に従う)</option>
              <option value="browser">{loginKeepText('browser')}</option>
              {Array.from({ length: 30 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {loginKeepText(n)}
                </option>
              ))}
            </select>
          }
          okLabel="決める"
          onOk={() => void p.op('login-keep', { loginKeep: value === '' ? null : value === 'browser' ? 'browser' : Number(value) }, (n) => `${n} 人を変えました`)}
        />
      );
    case 'candidates':
      return (
        <Confirm
          {...common}
          title="代表の候補の数 (この人たちだけ)"
          message={
            <select value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">決めない (講座に従う)</option>
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          }
          okLabel="決める"
          onOk={() => void p.op('candidates', { candidates: value === '' ? null : Number(value) }, (n) => `${n} 人を変えました`)}
        />
      );
    case 'move':
      return (
        <Confirm
          {...common}
          title="ほかの講座へ移す"
          message={
            <select value={value} onChange={(e) => setValue(e.target.value)}>
              {p.others.map((g) => (
                <option key={g.id} value={String(g.id)}>
                  {g.name}
                </option>
              ))}
            </select>
          }
          okLabel="移す"
          onOk={() => void p.op('move', { group: Number(value) }, (n) => `${n} 人を移しました`)}
        />
      );
    case 'rename':
      return (
        <Confirm
          {...common}
          title="ニックネームを直す"
          message={
            <>
              <p className="muted small">ふさわしくない名前を直すときに。本名は入れないでください。</p>
              <label className="field">
                ニックネーム
                <input value={value} onChange={(e) => setValue(e.target.value)} maxLength={30} />
              </label>
            </>
          }
          okLabel="直す"
          okDisabled={value.trim() === ''}
          onOk={() => p.onRename(ask.person.serial)}
        />
      );
  }
}
