import { useState } from 'react';
import type { GroupView, GroupVisibility } from '../../shared/ipc';
import { ActionMenu, MenuItem, MenuSeparator } from '../components/ActionMenu';
import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { bridge, unwrap } from '../bridge';
import { CANDIDATE_OPTIONS, LOGIN_KEEP_OPTIONS, candidatesOfValue, candidatesText, candidatesValue, dateTime, loginKeepOfValue, loginKeepText, loginKeepValue } from '../format';
import { useAction, useRemote } from '../hooks';
import { GroupVisibilityFields, visibilityProblem, visibilitySummary } from './GroupVisibilityFields';

const daysText = (days: number | null): string => (days === null ? 'コードは期限なし' : `コード期限 ${days} 日`);

/** 設定の要約 (1 行)。ログインの設定と、順位を見せない設定は、決めているときだけ出す (ふだんは、静かに) */
function summaryOf(g: GroupView): string {
  const days = g.fixed ? `${daysText(g.validityDays)} (サーバーの設定)` : `${daysText(g.validityDays)}${g.expiryLocked ? ' (固定)' : ''}`;
  const keep = g.loginKeep === undefined ? '' : ` ・ ログイン: ${loginKeepText(g.loginKeep)}`;
  const rank = g.hideRanking ? ' ・ グループの順位: 見せない' : '';
  const cand = g.candidates === undefined || g.candidates === 0 ? '' : ` ・ ${candidatesText(g.candidates)}`;
  return `${days}${keep}${rank}${cand}${visibilitySummary(g.visibility)}`;
}

/**
 * グループ (講習会・大会などの単位) の管理: 作る・設定を直す・ログインを解除・消す。
 * 設定は、コードの期限 (日数。一括発行と期限の延長の既定) と、ログインを残す長さ (共用のパソコンの講習会は「ブラウザを閉じるまで」) と、
 * 参加者にグループの中の順位を見せるか (既定は見せる。一般参加のグループは、いつも見せない) と、
 * 順位表と名前を見せる範囲 (参加者が選ぶ前の最初の値と、上限) と、控えの数 (既定は控えなし)。
 * 行に常に見えるのは「一覧で見る」と「操作」だけ。設定を直す・ログインを解除・消すは、「操作」の中 (消すのは、赤)。
 * メンバー (失効したコードも含む) がいるグループは、消せない (先に、別のグループへ移す)。
 * 一般参加のグループは、固定 (変えられるのは控えの数だけ。削除はできない。コードの期限は、サーバーの設定)
 */
export function GroupsPage({ onShowMembers, onIssue, onShowRanking }: { onShowMembers?: (id: number) => void; onIssue?: (id: number) => void; onShowRanking?: (id: number) => void }) {
  const { value: groups, setValue: setGroups, error, reload } = useRemote<GroupView[]>(() => bridge.groups());
  const { error: actionError, message, run } = useAction();

  // 作る (名前だけで作れる。詳しい設定は、開いたときだけ)
  const [newName, setNewName] = useState('');
  const [newDays, setNewDays] = useState('');
  const [newNoExpiry, setNewNoExpiry] = useState(false);
  const [newKeep, setNewKeep] = useState('');
  // 設定を直している (1 枚のダイアログ)
  const [editing, setEditing] = useState<{ id: number; name: string; days: string; noExpiry: boolean; keep: string; showRanking: boolean; allowNickname: boolean; visibility: GroupVisibility; candidates: string } | null>(null);
  // 一般参加のグループの、控えの数を直している (変えられるのは、これだけ)
  const [editingFixed, setEditingFixed] = useState<{ id: number; name: string; candidates: string } | null>(null);
  // ログインを解除・消す の確認
  const [cutting, setCutting] = useState<GroupView | null>(null);
  const [deleting, setDeleting] = useState<GroupView | null>(null);
  const [busy, setBusy] = useState(false);

  /** サーバーの既定のコードの期限 (日数。一般参加のグループの値) */
  const serverDays = groups?.find((g) => g.fixed)?.validityDays ?? 30;

  const create = () =>
    run(async () => {
      const name = newName.trim();
      const validityDays = newNoExpiry ? null : newDays.trim() === '' ? serverDays : Number(newDays);
      setGroups(await unwrap(bridge.createGroup(name, validityDays, loginKeepOfValue(newKeep))));
      setNewName('');
      setNewDays('');
      setNewNoExpiry(false);
      setNewKeep('');
      return `グループ「${name}」を作りました`;
    });

  const save = async () => {
    if (!editing) return;
    const e = editing;
    setBusy(true);
    try {
      await run(async () => {
        const name = e.name.trim();
        const validityDays = e.noExpiry ? null : Number(e.days);
        setGroups(
          await unwrap(bridge.updateGroup(e.id, { name, validityDays, loginKeep: loginKeepOfValue(e.keep) ?? null, showRanking: e.showRanking, allowNickname: e.allowNickname, visibility: e.visibility, candidates: candidatesOfValue(e.candidates) })),
        );
        return `グループ「${name}」の設定を直しました`;
      });
    } finally {
      setBusy(false);
      setEditing(null);
    }
  };

  const saveFixed = async () => {
    if (!editingFixed) return;
    const e = editingFixed;
    setBusy(true);
    try {
      await run(async () => {
        setGroups(await unwrap(bridge.updateGroup(e.id, { candidates: candidatesOfValue(e.candidates) })));
        return `「${e.name}」の控えの数を直しました`;
      });
    } finally {
      setBusy(false);
      setEditingFixed(null);
    }
  };

  const cut = async () => {
    if (!cutting) return;
    const target = cutting;
    setBusy(true);
    try {
      await run(async () => {
        await unwrap(bridge.cutGroupSessions(target.id));
        return `グループ「${target.name}」の全員のログインを解除しました。コードとプログラムは、そのままです`;
      });
    } finally {
      setBusy(false);
      setCutting(null);
    }
  };

  /** 試合の順番を優先にする・やめる (変わるのは順番だけ。元に戻せるので、確かめない) */
  const prioritize = (g: GroupView, priority: boolean) =>
    run(async () => {
      const changed = await unwrap(bridge.setGroupPriority(g.id, priority));
      setGroups(await unwrap(bridge.groups()));
      return priority ? `「${g.name}」の ${changed} 人の試合を優先します。順位が落ち着いた人から、自動で終わります` : `「${g.name}」の ${changed} 人の優先をやめました`;
    });
  /** 優先の操作 (試合を待っている人・優先にしている人がいるグループだけに出す) */
  const priorityItems = (g: GroupView, close: () => void) => (
    <>
      {(g.waiting ?? 0) > (g.priority ?? 0) ? (
        <MenuItem
          title="いまのメンバーのうち、試合を待っている人の試合を、先に行います。あとから入った人は入りません"
          onClick={() => {
            close();
            void prioritize(g, true);
          }}
        >
          試合を優先する (待っている {g.waiting} 人)
        </MenuItem>
      ) : null}
      {(g.priority ?? 0) > 0 ? (
        <MenuItem
          onClick={() => {
            close();
            void prioritize(g, false);
          }}
        >
          優先をやめる ({g.priority} 人)
        </MenuItem>
      ) : null}
    </>
  );

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    setBusy(true);
    try {
      await run(async () => {
        setGroups(await unwrap(bridge.deleteGroup(target.id)));
        return `グループ「${target.name}」を消しました`;
      });
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <>
      <p className="lead">
        グループは、講習会や大会などの単位です。名前を直しても、コードは変わりません。
        メンバー (失効したコードも含む) がいるグループは消せないので、先に「参加者」の一覧で、ほかのグループへ移してください。
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      <Card title="グループを作る">
        <div className="inline">
          <input className="input" maxLength={20} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例: 舞鶴 11 月の講習会" aria-label="新しいグループの名前" />
          <button type="button" className="btn btn--primary" disabled={newName.trim() === ''} onClick={() => void create()}>
            作る
          </button>
        </div>
        <details className="fold">
          <summary>詳しい設定 (コードの期限・ログイン)</summary>
          <div className="inline">
            <label>
              コードの期限{' '}
              <input
                className="input input--short"
                type="number"
                min={1}
                max={3000}
                value={newDays}
                disabled={newNoExpiry}
                placeholder={String(serverDays)}
                onChange={(e) => setNewDays(e.target.value)}
                aria-label="コードの期限 (日後まで)"
              />{' '}
              日後まで
            </label>
            <label className="check">
              <input type="checkbox" checked={newNoExpiry} onChange={(e) => setNewNoExpiry(e.target.checked)} /> 期限なし
            </label>
            <label>
              ログインを残す長さ{' '}
              <select className="input" value={newKeep} onChange={(e) => setNewKeep(e.target.value)} aria-label="ログインを残す長さ">
                {LOGIN_KEEP_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted small">
            コードの期限を空にすると、サーバーの既定 ({serverDays} 日) になります。パソコンを共用する講習会は、「ブラウザを閉じるまで」にします。
          </p>
        </details>
      </Card>

      <div className="toolbar">
        <span className="muted small">{groups === null ? '' : `${groups.length} グループ`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>
      {groups === null ? null : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>名前</th>
                <th>設定</th>
                <th>有効 / 全体</th>
                <th>作成</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.name}
                    {g.fixed ? <span className="muted small"> (固定)</span> : null}
                    {g.organizer ? (
                      <div className={g.organizer.pending ? 'warn small' : 'muted small'}>
                        主催者: {g.organizer.name}
                        {g.organizer.pending ? ' (承認待ち)' : ''}
                      </div>
                    ) : null}
                  </td>
                  <td>{summaryOf(g)}</td>
                  <td>
                    {g.active} / {g.total}
                    {g.priority ? <div className="muted small">優先中 {g.priority} 人</div> : null}
                  </td>
                  <td>{g.fixed ? '—' : dateTime(g.createdAt)}</td>
                  <td>
                    <div className="inline inline--nowrap">
                      {onShowMembers ? (
                        <button type="button" className="btn" disabled={g.total === 0} title={g.total === 0 ? 'メンバーがいません' : undefined} onClick={() => onShowMembers(g.id)}>
                          一覧で見る
                        </button>
                      ) : null}
                      {g.fixed ? (
                        <ActionMenu label="操作" align="end">
                          {(close) => (
                            <>
                              <MenuItem
                                title="一般参加のグループで変えられる設定は、控えの数だけです"
                                onClick={() => {
                                  close();
                                  setEditingFixed({ id: g.id, name: g.name, candidates: candidatesValue(g.candidates) });
                                }}
                              >
                                控えの数を直す…
                              </MenuItem>
                              {priorityItems(g, close)}
                            </>
                          )}
                        </ActionMenu>
                      ) : (
                        <ActionMenu label="操作" align="end">
                          {(close) => (
                            <>
                              {onIssue ? (
                                <MenuItem
                                  onClick={() => {
                                    close();
                                    onIssue(g.id);
                                  }}
                                >
                                  コードを発行…
                                </MenuItem>
                              ) : null}
                              <MenuItem
                                onClick={() => {
                                  close();
                                  setEditing({
                                    id: g.id,
                                    name: g.name,
                                    days: g.validityDays === null ? '' : String(g.validityDays),
                                    noExpiry: g.validityDays === null,
                                    keep: loginKeepValue(g.loginKeep),
                                    showRanking: g.hideRanking !== true,
                                    allowNickname: g.noNickname !== true,
                                    visibility: { ...g.visibility },
                                    candidates: candidatesValue(g.candidates),
                                  });
                                }}
                              >
                                設定を直す…
                              </MenuItem>
                              {g.organizer || g.expiryLocked ? (
                                <MenuItem
                                  title={g.expiryLocked ? '主催者が、このグループの既定の有効日数を変えられるようにします' : '主催者が、このグループの既定の有効日数を変えられないようにします (管理者は変えられます)'}
                                  onClick={() => {
                                    close();
                                    void run(async () => {
                                      await unwrap(bridge.setGroupExpiryLock(g.id, !g.expiryLocked));
                                      setGroups(await unwrap(bridge.groups()));
                                      return g.expiryLocked ? `「${g.name}」の期限の固定を外しました` : `「${g.name}」の期限を固定しました (主催者は変えられません)`;
                                    });
                                  }}
                                >
                                  {g.expiryLocked ? '期限の固定を外す' : '期限を固定する (主催者は変えられなくなる)'}
                                </MenuItem>
                              ) : null}
                              {onShowRanking ? (
                                <MenuItem
                                  disabled={g.total === 0}
                                  title={g.total === 0 ? 'メンバーがいません' : 'このグループの人だけの順位表 (印刷・CSV もできます)'}
                                  onClick={() => {
                                    close();
                                    onShowRanking(g.id);
                                  }}
                                >
                                  グループの順位を見る
                                </MenuItem>
                              ) : null}
                              {priorityItems(g, close)}
                              <MenuItem
                                disabled={g.active === 0}
                                title={g.active === 0 ? '有効なコードがありません' : 'このグループの全員のログインを解除します (コードとプログラムは、そのまま)'}
                                onClick={() => {
                                  close();
                                  setCutting(g);
                                }}
                              >
                                全員のログインを解除…
                              </MenuItem>
                              <MenuSeparator />
                              <MenuItem
                                tone="danger"
                                disabled={g.total > 0}
                                title={g.total > 0 ? 'メンバーがいます。先に、別のグループへ移してください' : undefined}
                                onClick={() => {
                                  close();
                                  setDeleting(g);
                                }}
                              >
                                消す…
                              </MenuItem>
                            </>
                          )}
                        </ActionMenu>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing ? (
        <ConfirmDialog
          title="グループの設定"
          confirmLabel="保存"
          busy={busy}
          confirmDisabled={editing.name.trim() === '' || (!editing.noExpiry && editing.days.trim() === '') || visibilityProblem(editing.visibility) !== null}
          onConfirm={() => void save()}
          onCancel={() => setEditing(null)}
        >
          <div className="menu__form">
            <label>
              名前{' '}
              <input className="input" maxLength={20} value={editing.name} onChange={(ev) => setEditing({ ...editing, name: ev.target.value })} aria-label="グループの名前" />
            </label>
            <div className="inline">
              <label>
                コードの期限{' '}
                <input className="input input--short" type="number" min={1} max={3000} value={editing.days} disabled={editing.noExpiry} onChange={(ev) => setEditing({ ...editing, days: ev.target.value })} aria-label="コードの期限 (日後まで)" />{' '}
                日後まで
              </label>
              <label className="check">
                <input type="checkbox" checked={editing.noExpiry} onChange={(ev) => setEditing({ ...editing, noExpiry: ev.target.checked })} /> 期限なし
              </label>
            </div>
            <label>
              ログインを残す長さ{' '}
              <select className="input" value={editing.keep} onChange={(ev) => setEditing({ ...editing, keep: ev.target.value })} aria-label="ログインを残す長さ">
                {LOGIN_KEEP_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={editing.showRanking} onChange={(ev) => setEditing({ ...editing, showRanking: ev.target.checked })} /> 参加者に、グループの中の順位を見せる
            </label>
            <label className="check">
              <input type="checkbox" checked={editing.allowNickname} onChange={(ev) => setEditing({ ...editing, allowNickname: ev.target.checked })} /> 参加者が、ニックネームを申し込める
            </label>
            <p className="menu__note">外すと、このグループの人は呼び名 (色と動物) だけになり、ニックネームの申請もありません。名前を確かめる手間をなくしたいときや、本名を書いてしまいそうなときに外します。もう決まったニックネームは、そのままです。</p>
            <p className="menu__note">コードの期限は、一括発行と期限の延長の既定です。ログインの設定は、次にログインしたときから効きます (いまのログインは、そのまま)。</p>
            <p className="menu__note">グループの中の順位は、リーグの画面のランキングに「自分のグループ」として出ます (グループの名前は出ません)。順位で比べたくない授業などでは、外します。</p>
            <GroupVisibilityFields value={editing.visibility} onChange={(visibility) => setEditing({ ...editing, visibility })} />
            <CandidatesField value={editing.candidates} onChange={(candidates) => setEditing({ ...editing, candidates })} />
          </div>
        </ConfirmDialog>
      ) : null}

      {editingFixed ? (
        <ConfirmDialog title={`「${editingFixed.name}」の控えの数`} confirmLabel="保存" busy={busy} onConfirm={() => void saveFixed()} onCancel={() => setEditingFixed(null)}>
          <div className="menu__form">
            <CandidatesField value={editingFixed.candidates} onChange={(candidates) => setEditingFixed({ ...editingFixed, candidates })} />
          </div>
        </ConfirmDialog>
      ) : null}

      {cutting ? (
        <ConfirmDialog title={`グループ「${cutting.name}」の全員のログインを解除しますか？`} confirmLabel="ログインを解除" level="warn" busy={busy} onConfirm={() => void cut()} onCancel={() => setCutting(null)}>
          <p>このグループの全員が、いまのログインを使えなくなります (どの端末でも)。コードとプログラムは、そのままです。コードを入れ直せば、またログインできます。</p>
          <p>講習会が終わったあとや、共用のパソコンに、ログインが残っていそうなときに使います。</p>
        </ConfirmDialog>
      ) : null}

      {deleting ? (
        <ConfirmDialog title={`グループ「${deleting.name}」を消しますか？`} confirmLabel="消す" level="danger" busy={busy} onConfirm={() => void remove()} onCancel={() => setDeleting(null)}>
          <p>メンバーのいないグループです。消しても、コードやプログラムには影響しません。</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** 控えの数 (グループの設定)。控えは、組み込みの AI とだけ戦い、順位表にのらない版 */
function CandidatesField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <>
      <label>
        控えの数{' '}
        <select className="input" value={value} onChange={(ev) => onChange(ev.target.value)} aria-label="控えの数">
          {CANDIDATE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <p className="menu__note">
        控えは、代表とは別にエントリーできるプログラムです。組み込みの AI とだけ戦い、順位表にはのりません (改良した版を、代表のレーティングに触れずに試せます)。参加者の一覧で、一人ずつの数も決められます (そちらが優先)。減らすと、多いぶんの控え (古いもの) は、すぐに試合をお休みします (消えません)。
      </p>
    </>
  );
}
