import type { AdminStatus } from '../../../shared/ipc';
import { PC_STATE_TEXT, elapsedText, isBackupOld } from '@league/invite/client';
import { dateTime } from '../../format';
import type { Dest } from '../../nav';
import { agentState, sinceText } from './status';

/** バックアップ: 最後に取った時刻 (常設の PC・管理アプリのどれで取っても) と、常設の PC (保守プログラム) の状態 */
export function BackupCard({ s, go }: { s: AdminStatus; go: (p: Dest) => void }) {
  const a = agentState(s);
  const at = s.lastBackupAt; // 前の版のサーバーは返さない (undefined)
  const old = at !== undefined && isBackupOld(at, s.now);
  return (
    <div className="card">
      <h3>バックアップ</h3>
      {at === undefined ? null : (
        <div>
          <div className={old ? 'card__value warn' : 'card__value'}>{at === null ? '記録なし' : elapsedText(s.now - at)}</div>
          <div className="muted">{at === null ? 'まだ取っていないか、わかりません' : `${dateTime(at)}${old ? '。新しく取ってください' : ''}`}</div>
        </div>
      )}
      <dl className="facts">
        <dt>常設の PC</dt>
        <dd className={a === 'stale' ? 'warn' : undefined}>{a === 'none' ? '未使用' : `${PC_STATE_TEXT[a]} (最後の報告: ${sinceText(s.agent.lastSeenAt, s.now)})`}</dd>
      </dl>
      {a === 'ok' ? null : <p className="muted small">この PC の管理アプリでも、バックアップを取れます。</p>}
      <button type="button" className="btn card__foot" onClick={() => go('data')}>
        {old ? 'バックアップを取る' : 'バックアップを見る'}
      </button>
    </div>
  );
}
