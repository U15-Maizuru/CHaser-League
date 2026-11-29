import type { AdminStatus, LeagueSettings } from '../../shared/ipc';
import { Banner, PageHead } from '../components/Card';
import { useLeagueSettings, useServerStatus } from '../hooks';
import { bytesText, dateTime } from '../format';
import type { Dest } from '../nav';

/** 試合の実行プログラムとの通信が、これ以上なければ、途絶えたとみなす (分)。管理アプリの通知と同じ値 */
export const RUNNER_STALE_MINUTES = 10;

const ageText = (ms: number): string => {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'たったいま';
  if (m < 60) return `${m} 分前`;
  return `${Math.floor(m / 60)} 時間${m % 60} 分前`;
};

/** 保守プログラム (常設の PC) の状態 (ok: 報告がある / stale: 途絶えている / none: まだ報告がない) */
export function agentState(status: AdminStatus): { tone: 'ok' | 'stale' | 'none'; text: string; since: string | null } {
  const last = status.agent.lastSeenAt;
  if (last === null) return { tone: 'none', text: 'まだ報告がありません', since: null };
  const since = ageText(status.now - last);
  return status.now - last >= RUNNER_STALE_MINUTES * 60_000
    ? { tone: 'stale', text: `報告が途絶えています (最後の報告は ${since})`, since }
    : { tone: 'ok', text: `報告があります (最後の報告は ${since})`, since };
}

/** 試合の実行プログラムとの通信の状態 (ok: 通信がある / stale: 途絶えている / none: まだ通信がない) */
export function runnerState(status: AdminStatus): { tone: 'ok' | 'stale' | 'none'; text: string; since: string | null } {
  const last = status.runner.lastSeenAt;
  if (last === null) return { tone: 'none', text: 'まだ通信がありません', since: null };
  const since = ageText(status.now - last);
  return status.now - last >= RUNNER_STALE_MINUTES * 60_000
    ? { tone: 'stale', text: `通信が途絶えています (最後の通信は ${since})`, since }
    : { tone: 'ok', text: `通信があります (最後の通信は ${since})`, since };
}

function Stat({ label, value, sub, tone, onOpen }: { label: string; value: string; sub?: string; tone?: 'ok' | 'warn' | 'dim'; onOpen?: () => void }) {
  const body = (
    <>
      <div className="stat__label">{label}</div>
      <div className="stat__value">{value}</div>
      {sub ? <div className="stat__sub">{sub}</div> : null}
    </>
  );
  const cls = ['stat', tone ? `stat--${tone}` : '', onOpen ? 'stat--link' : ''].filter(Boolean).join(' ');
  // 押せるカードは、ボタンにする (キーボードでも開ける)
  return onOpen ? (
    <button type="button" className={cls} onClick={onOpen} title="この画面を開く">
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** 画面の上に出す、いま気をつけることの一覧 */
function Alerts({ status, settings, go }: { status: AdminStatus; settings: LeagueSettings | null; go: (p: Dest) => void }) {
  const runner = runnerState(status);
  /** 期限まで 1 日以内なら、あと何時間かの注意 (続けるなら、期限を延ばす) */
  const soon = (until: number | null): string => {
    if (until === null || until <= status.now || until - status.now > 24 * 3_600_000) return '';
    return ` あと約 ${Math.ceil((until - status.now) / 3_600_000)} 時間で終わります。続けるなら、「サーバー」で期限を延ばしてください。`;
  };
  const agent = agentState(status);
  return (
    <>
      {agent.tone === 'stale' ? <Banner tone="warn">保守プログラム (常設の PC) の{agent.text}。バックアップと自動復元が止まっているかもしれません。</Banner> : null}
      {runner.tone === 'stale' ? <Banner tone="warn">試合の実行プログラム (試合をするマシン) との{runner.text}。試合が進んでいないかもしれません。</Banner> : null}
      {status.paused ? <Banner tone="warn">試合を一時停止しています。実行プログラムには、新しい試合を渡していません（「サーバー」→「試合」で再開）。</Banner> : null}
      {settings?.publicRanking.active ? (
        <Banner tone="warn">
          ランキングを、招待コードなしで公開中です（{settings.publicRanking.until === null ? '' : `${dateTime(settings.publicRanking.until)} まで`}）
          {soon(status.expires.publicRanking)}
        </Banner>
      ) : null}
      {settings?.apply.active ? (
        <Banner>
          公開申請を受け付けています（{settings.apply.always || settings.apply.until === null ? '環境変数で、常に受け付け' : `${dateTime(settings.apply.until)} まで`}）
          {soon(status.expires.apply)}
        </Banner>
      ) : null}
      {settings?.notice ? <Banner>画面にお知らせを出しています: {settings.notice.text}</Banner> : null}
      {status.pendingCount > 0 ? (
        <Banner>
          確認待ちの申請が {status.pendingCount} 件あります{' '}
          <button type="button" className="btn" onClick={() => go('applications')}>
            申請を見る
          </button>
        </Banner>
      ) : null}
    </>
  );
}

/** ホーム: いまのサーバーの状態と、気をつけることを、1 画面で見る */
export function DashboardPage({ refreshKey, go }: { refreshKey: number; go: (p: Dest) => void }) {
  const status = useServerStatus(refreshKey, 30_000);
  const settings = useLeagueSettings(30_000);
  const s = status.value;
  const runner = s ? runnerState(s) : null;
  const agent = s ? agentState(s) : null;

  return (
    <section>
      <PageHead title="ホーム">
        <button type="button" className="btn" onClick={() => void Promise.all([status.reload(), settings.reload()])}>
          読み直す
        </button>
      </PageHead>
      {status.error ? <Banner tone="error">{status.error}</Banner> : null}
      {s ? (
        <>
          <Alerts status={s} settings={settings.value} go={go} />
          <div className="quick" aria-label="よく使う操作">
            <span className="muted small">よく使う操作:</span>
            <button type="button" className="btn" onClick={() => go('applications')}>
              申請を確認する{s.pendingCount > 0 ? ` (${s.pendingCount})` : ''}
            </button>
            <button type="button" className="btn" onClick={() => go('people')}>
              参加者を探す
            </button>
            <button type="button" className="btn" onClick={() => go('issue')}>
              コードを発行する
            </button>
            <button type="button" className="btn" onClick={() => go('server')}>
              バックアップを確認する
            </button>
          </div>
          <div className="stats">
            {/* 値は短く (数字のカードと並ぶので)。くわしいことは、下の小さい文字に出す */}
            <Stat
              label="試合の実行"
              value={runner!.tone === 'none' ? '未接続' : runner!.tone === 'ok' ? (s.runner.busy ? '試合中' : '通信あり') : '途絶えています'}
              sub={runner!.since === null ? 'まだ通信がありません。試合は、実行プログラムが通信しないと進みません' : `最後の通信は ${runner!.since}`}
              tone={runner!.tone === 'ok' ? 'ok' : runner!.tone === 'stale' ? 'warn' : 'dim'}
            />
            <Stat
              label="保守 (常設の PC)"
              value={agent!.tone === 'none' ? '未接続' : agent!.tone === 'ok' ? '報告あり' : '途絶えています'}
              sub={agent!.since === null ? 'まだ報告がありません。使わないときは、この PC でバックアップを取れます' : `${s.agent.agentId ?? ''} / 最後の報告: ${agent!.since}`}
              tone={agent!.tone === 'ok' ? 'ok' : agent!.tone === 'stale' ? 'warn' : 'dim'}
              onOpen={() => go('server')}
            />
            <Stat label="今日の試合" value={`${s.load.gamesToday} 試合`} sub={`稼働率 ${(s.load.dutyToday * 100).toFixed(1)}% / 平均 ${s.load.avgGameSeconds.toFixed(1)} 秒`} />
            <Stat label="対戦の対象" value={`${s.load.activeEntries} 人`} sub="対戦から外れていない参加者" onOpen={() => go('people')} />
            <Stat label="確認待ちの申請" value={`${s.pendingCount} 件`} sub={s.applyOpen ? '申請を受け付けています' : '申請は受け付けていません'} tone={s.pendingCount > 0 ? 'warn' : undefined} onOpen={() => go('applications')} />
            <Stat label="発行済みのコード" value={`${s.issuedCount} 件`} onOpen={() => go('people')} />
            <Stat label="データの使用量" value={bytesText(s.diskBytes)} sub="提出・棋譜・申請・台帳の合計" onOpen={() => go('server')} />
          </div>
          <p className="muted small">確認: {new Date().toLocaleTimeString('ja-JP')}（30 秒ごとに自動で読み直します）</p>
        </>
      ) : null}
    </section>
  );
}
