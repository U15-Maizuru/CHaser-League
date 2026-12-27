import type { AdminStatus, LeagueSettings } from '../../../shared/ipc';
import { Banner } from '../../components/Card';
import { dateTime } from '../../format';
import { agentState, runnerState, sinceText } from './status';

/** 画面の上に出す、いま気をつけることの一覧 */
export function Alerts({ status, settings }: { status: AdminStatus; settings: LeagueSettings | null }) {
  /** 期限まで 1 日以内なら、あと何時間かの注意 (続けるなら、期限を延ばす) */
  const soon = (until: number | null): string => {
    if (until === null || until <= status.now || until - status.now > 24 * 3_600_000) return '';
    return ` あと約 ${Math.ceil((until - status.now) / 3_600_000)} 時間で終わります。続けるなら、「サーバー」で期限を延ばしてください。`;
  };
  return (
    <>
      {agentState(status) === 'stale' ? <Banner tone="warn">保守プログラム (常設の PC) の報告が途絶えています (最後の報告は {sinceText(status.agent.lastSeenAt, status.now)})。バックアップと自動復元が止まっているかもしれません。</Banner> : null}
      {runnerState(status) === 'stale' ? <Banner tone="warn">試合の実行プログラム (試合をするマシン) との通信が途絶えています (最後の通信は {sinceText(status.runner.lastSeenAt, status.now)})。試合が進んでいないかもしれません。</Banner> : null}
      {status.paused ? <Banner tone="warn">試合を一時停止しています。実行プログラムには、新しい試合を割り当てません（「サーバー」→「試合」で再開）。</Banner> : null}
      {settings?.publicRanking.active ? (
        <Banner tone="warn">
          ランキングを、参加コードなしで公開中です（{settings.publicRanking.until === null ? '' : `${dateTime(settings.publicRanking.until)} まで`}）{soon(status.expires.publicRanking)}
        </Banner>
      ) : null}
      {settings?.join.active ? (
        <Banner>
          一般参加を受け付けています（{settings.join.always || settings.join.until === null ? '環境変数で、常に受け付け' : `${dateTime(settings.join.until)} まで`}）{soon(status.expires.join)}
        </Banner>
      ) : null}
      {settings?.notice ? <Banner>画面にお知らせを出しています: {settings.notice.text}</Banner> : null}
    </>
  );
}
