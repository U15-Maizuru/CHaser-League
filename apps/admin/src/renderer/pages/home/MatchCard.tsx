import type { AdminStatus } from '../../../shared/ipc';
import { PC_STATE_TEXT, elapsedText, matchesText, type PcState } from '@league/invite/client';
import type { Dest } from '../../nav';
import { runnerState, sinceText } from './status';

/** 試合の状態の印 (丸枠)。動かせるときだけ動かす設定なら、止まっているのはふつうのこと (警告にしない) */
function matchBadge(s: AdminStatus, r: PcState): { text: string; cls: string } {
  if (s.paused) return { text: '一時停止中', cls: 'status--revoked' };
  if (r === 'ok') return { text: s.runner.busy ? '試合中' : '待機中', cls: 'status--active' };
  if (s.matchPc === 'whenever') return { text: 'PC は停止中', cls: '' };
  return { text: PC_STATE_TEXT[r], cls: r === 'stale' ? 'status--warn' : '' };
}

/** 試合: 残りの試合・試合をする PC (実行プログラム)・今日の試合を、1 つにまとめる */
export function MatchCard({ s, go }: { s: AdminStatus; go: (p: Dest) => void }) {
  const r = runnerState(s);
  const badge = matchBadge(s, r);
  const m = s.matches; // 前の版のサーバーは返さない
  const text = m ? matchesText(m) : null;
  const left = m !== undefined && (m.state === 'ranking' || m.state === 'candidates');
  const stale = r === 'stale';
  const more = !left || s.paused ? '' : stale ? '。試合が進んでいません。試合をする PC を確かめてください' : r === 'ok' ? '' : '。PC を動かすと、試合を進めます';
  return (
    <div className="card">
      <div className="card__top">
        <h3>試合</h3>
        <span className={`status ${badge.cls}`}>{badge.text}</span>
      </div>
      {text ? (
        <div>
          <div className="card__value">{text.value === 'なし' ? '残りの試合はありません' : text.value}</div>
          <div className="muted">
            {text.sub}
            {m!.priority > 0 ? `。優先 ${m!.priority} 人` : ''}
            {more}
          </div>
        </div>
      ) : null}
      <dl className="facts">
        <dt>試合をする PC</dt>
        <dd className={stale ? 'warn' : undefined}>
          {r === 'none' ? '未接続 (実行プログラムを動かすと、試合が始まります)' : `${PC_STATE_TEXT[r]} (最後の通信: ${sinceText(s.runner.lastSeenAt, s.now)})`}
        </dd>
        {m ? (
          <>
            <dt>最後の試合</dt>
            <dd>{m.lastPairAt === null ? 'まだありません' : elapsedText(s.now - m.lastPairAt)}</dd>
          </>
        ) : null}
        <dt>今日の試合</dt>
        <dd>
          {s.load.gamesToday} 試合{s.load.gamesToday > 0 ? ` (平均 ${s.load.avgGameSeconds.toFixed(1)} 秒)` : ''}
        </dd>
      </dl>
      <button type="button" className="btn card__foot" onClick={() => go('match')}>
        試合の設定
      </button>
    </div>
  );
}
