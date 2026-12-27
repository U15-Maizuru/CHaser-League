// 参加者の一覧で、選んだ人への操作 (画面の下に固定した帯)。
// 常に見えるのは印刷と 5 つのメニュー (期限・グループ・ログイン・控え・その他) だけ。入力のある操作は、メニューの中。押せない操作は、出さない

import { useState } from 'react';
import type { GroupView } from '../../../shared/ipc';
import { ActionMenu, MenuItem, MenuSeparator } from '../../components/ActionMenu';
import { CANDIDATE_OPTIONS, LOGIN_KEEP_OPTIONS } from '../../format';

export function SelectionBar({
  count,
  printable,
  extendable,
  movable,
  revokable,
  revokeOnlyLeftovers,
  waiting,
  prioritized,
  groups,
  onClear,
  onPrint,
  onExtend,
  onMove,
  onKeep,
  onCandidates,
  onCut,
  onPriority,
  onRevoke,
}: {
  /** 選んだ人の数 */
  count: number;
  /** 参加カードに出せる人 (いま使えるコード) の数 */
  printable: number;
  /** 期限を延ばせる・ログインを変えられる人 (失効していないコード) の数 */
  extendable: number;
  /** グループを移せる人 (コードのある人) の数 */
  movable: number;
  /** 失効にする (または、残ったプログラムを消す) 人の数 */
  revokable: number;
  /** 失効の対象が、すでに失効した人だけ (残ったプログラムを消すだけ) */
  revokeOnlyLeftovers: boolean;
  /** 試合を待っていて、まだ優先にしていない人の数 */
  waiting: number;
  /** 試合の順番を優先にしている人の数 */
  prioritized: number;
  groups: readonly GroupView[];
  onClear: () => void;
  onPrint: () => void;
  /** 期限を延ばす。days が null なら、それぞれの人のグループの既定の日数 */
  onExtend: (how: { days: number | null; noExpiry: boolean }) => void;
  onMove: (groupId: number) => void;
  /** ログインを残す長さ (LOGIN_KEEP_OPTIONS の値。'' はグループに従う) */
  onKeep: (value: string) => void;
  /** 控えの数 (CANDIDATE_OPTIONS の値。'' はグループに従う) */
  onCandidates: (value: string) => void;
  onCut: () => void;
  /** 試合の順番を優先にする・やめる */
  onPriority: (priority: boolean) => void;
  onRevoke: () => void;
}) {
  // 期限の延長の入力。日数が空なら、それぞれの人のグループの既定のコードの期限 (日数)で延ばす
  const [extendDays, setExtendDays] = useState('');
  const [extendNoExpiry, setExtendNoExpiry] = useState(false);
  // 選んだ人のログインを残す長さ ('' は「決めない」= グループに従う)
  const [keepTo, setKeepTo] = useState('');
  // 選んだ人の、控えの数 ('' は「決めない」= グループに従う)
  const [candidatesTo, setCandidatesTo] = useState('');
  // 選んだ人を移す先のグループ (ID。'' は、まだ選んでいない)
  const [moveTo, setMoveTo] = useState('');

  return (
    <div className="action-bar no-print" role="region" aria-label="選んだ人への操作">
      <div className="inline">
        <strong>選んだ {count} 人</strong>
        <button type="button" className="btn" onClick={onClear}>
          解除
        </button>
        <span className="toolbar__end" />
        <button type="button" className="btn" disabled={printable === 0} onClick={onPrint} title="いま使えるコード (有効) だけが、カードになります">
          参加カードを印刷 ({printable} 人)
        </button>
        <ActionMenu label="期限" placement="up" align="end" disabled={extendable === 0}>
          {(close) => (
            <div className="menu__form">
              <label>
                <input
                  className="input input--short"
                  type="number"
                  min={1}
                  max={3000}
                  value={extendDays}
                  disabled={extendNoExpiry}
                  placeholder="既定"
                  title="空にすると、それぞれのグループの既定の日数"
                  onChange={(e) => setExtendDays(e.target.value)}
                />{' '}
                日後まで
              </label>
              <label className="check">
                <input type="checkbox" checked={extendNoExpiry} onChange={(e) => setExtendNoExpiry(e.target.checked)} /> 期限なし
              </label>
              <p className="menu__note">いまより短くはしません。コードは変わりません。期限が切れた人も、延ばすと、また使えます (失効した人は戻りません)。仮IDの人は、仮IDの期限も延びます。</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  close();
                  onExtend({ days: extendDays.trim() === '' ? null : Number(extendDays), noExpiry: extendNoExpiry });
                }}
              >
                期限を延ばす ({extendable} 人)
              </button>
            </div>
          )}
        </ActionMenu>
        <ActionMenu label="グループ" placement="up" align="end" disabled={movable === 0}>
          {(close) => (
            <div className="menu__form">
              <select className="input" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="移す先のグループ">
                <option value="">移す先を選ぶ</option>
                {groups
                  .filter((g) => !g.fixed)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.active} 人)
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="btn btn--primary"
                disabled={moveTo === ''}
                onClick={() => {
                  close();
                  onMove(Number(moveTo)); // うまくいけば、選択が外れて、この帯ごと消える
                }}
              >
                選んだ {movable} 人を移す
              </button>
            </div>
          )}
        </ActionMenu>
        <ActionMenu label="ログイン" placement="up" align="end" disabled={extendable === 0}>
          {(close) => (
            <>
              <div className="menu__form">
                <label>
                  残す長さ{' '}
                  <select className="input" value={keepTo} onChange={(e) => setKeepTo(e.target.value)} aria-label="選んだ人のログインを残す長さ">
                    {LOGIN_KEEP_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.value === '' ? 'グループに従う' : o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="menu__note">グループの設定より、この人だけの設定が優先されます。次にログインしたときから効きます。</p>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    close();
                    onKeep(keepTo);
                  }}
                >
                  この設定にする ({extendable} 人)
                </button>
              </div>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  close();
                  onCut();
                }}
              >
                ログインを解除… ({extendable} 人)
              </MenuItem>
            </>
          )}
        </ActionMenu>
        <ActionMenu label="控え" placement="up" align="end" disabled={extendable === 0}>
          {(close) => (
            <div className="menu__form">
              <label>
                控えの数{' '}
                <select className="input" value={candidatesTo} onChange={(e) => setCandidatesTo(e.target.value)} aria-label="選んだ人の、控えの数">
                  {CANDIDATE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.value === '' ? 'グループに従う' : o.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="menu__note">控えは、組み込みの AI とだけ戦い、順位表にのらないプログラムです。グループの設定より、この人だけの数が優先されます。すぐに効きます。減らすと、多いぶんの控え (古いもの) は試合をお休みします (消えません)。</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  close();
                  onCandidates(candidatesTo);
                }}
              >
                この数にする ({extendable} 人)
              </button>
            </div>
          )}
        </ActionMenu>
        <ActionMenu label="その他" placement="up" align="end" disabled={revokable + waiting + prioritized === 0}>
          {(close) => (
            <>
              {waiting > 0 ? (
                <MenuItem
                  title="試合を待っている人の試合を、先に行います。順位が落ち着くと、自動で終わります"
                  onClick={() => {
                    close();
                    onPriority(true);
                  }}
                >
                  試合を優先する ({waiting} 人)
                </MenuItem>
              ) : null}
              {prioritized > 0 ? (
                <MenuItem
                  onClick={() => {
                    close();
                    onPriority(false);
                  }}
                >
                  優先をやめる ({prioritized} 人)
                </MenuItem>
              ) : null}
              {waiting + prioritized > 0 && revokable > 0 ? <MenuSeparator /> : null}
              {revokable > 0 ? (
                <MenuItem
                  tone="danger"
                  onClick={() => {
                    close();
                    onRevoke();
                  }}
                >
                  {revokeOnlyLeftovers ? 'プログラムを消す…' : '失効にする…'} ({revokable} 人)
                </MenuItem>
              ) : null}
            </>
          )}
        </ActionMenu>
      </div>
    </div>
  );
}
