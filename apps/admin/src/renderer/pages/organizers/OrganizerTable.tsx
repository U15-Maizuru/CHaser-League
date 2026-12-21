import { ORGANIZER_STATE_TEXT } from '@league/invite/client';
import type { OrganizerAdminView } from '../../../shared/ipc';
import { ActionMenu, MenuItem, MenuSeparator } from '../../components/ActionMenu';
import { dateTime } from '../../format';

/** 1 人の主催者への操作 (中身はページが持つ) */
export interface OrganizerHandlers {
  edit: (o: OrganizerAdminView) => void;
  assign: (o: OrganizerAdminView) => void;
  unassign: (o: OrganizerAdminView, g: { id: number; name: string }) => void;
  reissue: (o: OrganizerAdminView) => void;
  audit: (o: OrganizerAdminView) => void;
  stop: (o: OrganizerAdminView) => void;
  resume: (o: OrganizerAdminView) => void;
  remove: (o: OrganizerAdminView) => void;
}

/** 主催者の一覧の表 */
export function OrganizerTable({ organizers, on }: { organizers: OrganizerAdminView[]; on: OrganizerHandlers }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>名前</th>
            <th>状態</th>
            <th>グループ</th>
            <th>有効 / 上限</th>
            <th>資格の期限</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {organizers.map((o) => (
            <tr key={o.id} className={o.state === 'held' || o.state === 'expired' ? 'row--warn' : o.state === 'stopped' ? 'row--dim' : undefined}>
              <td>
                {o.name}
                {o.self ? <span className="muted small"> (管理者自身)</span> : null}
              </td>
              <td>
                {o.state === 'held' ? <span className="warn">{ORGANIZER_STATE_TEXT[o.state]}</span> : ORGANIZER_STATE_TEXT[o.state]}
                {o.state === 'unregistered' && o.codeExpiresAt !== null ? <div className="muted small">コードは {dateTime(o.codeExpiresAt)} まで</div> : null}
                {o.state !== 'unregistered' ? (
                  <div className="muted small">
                    パスキー {o.passkeys} 個・通知 {o.pushCount} 台
                  </div>
                ) : null}
                {/* 最後のログインは、状態の一部として出す (列を増やすと、狭い窓で表がはみ出る) */}
                {o.lastLoginAt !== null ? <div className="muted small">最後のログイン {dateTime(o.lastLoginAt)}</div> : null}
              </td>
              <td>
                {o.groups.map((g) => g.name).join('、') || <span className="muted">なし</span>}
                {o.pendingGroups.length > 0 ? <div className="warn small">承認待ち: {o.pendingGroups.map((g) => g.name).join('、')}</div> : null}
              </td>
              <td className={o.activeCount >= o.settings.issueCap ? 'warn' : undefined}>
                {o.activeCount} / {o.settings.issueCap}
                <div className="muted small">{o.settings.freeGroups ? 'グループは自由に作れる' : 'グループは承認制'}</div>
              </td>
              <td>{dateTime(o.expiresAt)}</td>
              <td>
                <div className="inline inline--nowrap">
                  {o.state === 'held' || o.state === 'stopped' ? (
                    <button type="button" className="btn" onClick={() => on.resume(o)}>
                      再開
                    </button>
                  ) : null}
                  <ActionMenu label="操作" align="end">
                    {(close) => (
                      <>
                        <MenuItem onClick={() => (close(), on.edit(o))}>設定を直す…</MenuItem>
                        <MenuItem onClick={() => (close(), on.assign(o))}>グループを追加…</MenuItem>
                        {o.groups.length > 0 ? <MenuSeparator /> : null}
                        {o.groups.map((g) => (
                          <MenuItem key={g.id} onClick={() => (close(), on.unassign(o, g))}>
                            「{g.name}」を外す
                          </MenuItem>
                        ))}
                        <MenuSeparator />
                        <MenuItem onClick={() => (close(), on.reissue(o))}>主催者コードを出し直す</MenuItem>
                        <MenuItem onClick={() => (close(), on.audit(o))}>操作の記録を見る</MenuItem>
                        <MenuSeparator />
                        {o.state !== 'stopped' && o.state !== 'held' ? <MenuItem onClick={() => (close(), on.stop(o))}>停止する…</MenuItem> : null}
                        <MenuItem tone="danger" onClick={() => (close(), on.remove(o))}>
                          消す…
                        </MenuItem>
                      </>
                    )}
                  </ActionMenu>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
