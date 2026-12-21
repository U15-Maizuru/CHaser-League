// 講座の画面のタブ (参加者・発行・順位表と対戦の記録・設定)

import type { ReactNode } from 'react';

export type Tab = 'people' | 'issue' | 'records' | 'settings';

const TABS: [Tab, string][] = [
  ['people', '参加者'],
  ['issue', '参加コードの発行'],
  ['records', '順位表・対戦の記録'],
  ['settings', '講座の設定'],
];

export function Tabs({ tab, onPick, nameRequests }: { tab: Tab; onPick: (t: Tab) => void; nameRequests: number }): ReactNode {
  return (
    <div className="tabs" role="tablist" aria-label="この講座の中">
      {TABS.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} className="tab" onClick={() => onPick(id)}>
          {label}
          {id === 'people' && nameRequests > 0 ? <span className="tab-badge">名前の申請 {nameRequests}</span> : null}
        </button>
      ))}
    </div>
  );
}
