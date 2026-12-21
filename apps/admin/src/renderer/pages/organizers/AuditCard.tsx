import type { OrganizerAuditEntry } from '../../../shared/ipc';
import { Card } from '../../components/Card';
import { dateTime } from '../../format';
import { auditText } from './text';

/**
 * 主催者の操作の記録。only を渡すと、その 1 人の記録 (戻るボタンつき)。
 * entries が null のあいだ (読み込み中) は、表を出さない
 */
export function AuditCard({
  entries,
  only,
  nameOf,
  onBack,
}: {
  entries: OrganizerAuditEntry[] | null;
  only: string | null;
  nameOf: (id: string) => string | undefined;
  onBack: () => void;
}) {
  return (
    <Card title={only !== null ? `「${nameOf(only) ?? ''}」の操作の記録` : '主催者の操作の記録'} description="どの主催者が、いつ、何をしたか (新しい順)。コードの再表示は、色を付けています。ニックネームや却下の理由は、記録に残りません。">
      {only !== null ? (
        <p>
          <button type="button" className="btn" onClick={onBack}>
            全員の記録に戻る
          </button>
        </p>
      ) : null}
      {entries === null ? null : entries.length === 0 ? (
        <p className="muted">操作の記録はありません</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>日時</th>
                <th>主催者</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((a, i) => (
                <tr key={`${a.at}-${i}`} className={a.action === 'code-show' ? 'row--warn' : undefined}>
                  <td>{dateTime(a.at)}</td>
                  <td>{nameOf(a.organizer) ?? a.name}</td>
                  <td>{auditText(a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
