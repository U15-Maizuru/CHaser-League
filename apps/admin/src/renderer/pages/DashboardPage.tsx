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
  if (last === null) return { tone: 'none', text: '報告なし', since: null };
  const since = ageText(status.now - last);
  return status.now - last >= RUNNER_STALE_MINUTES * 60_000 ? { tone: 'stale', text: `報告が途絶えています (最後の報告は ${since})`, since } : { tone: 'ok', text: `報告があります (最後の報告は ${since})`, since };
}

/** 試合の実行プログラムとの通信の状態 (ok: 通信がある / stale: 途絶えている / none: まだ通信がない) */
export function runnerState(status: AdminStatus): { tone: 'ok' | 'stale' | 'none'; text: string; since: string | null } {
  const last = status.runner.lastSeenAt;
  if (last === null) return { tone: 'none', text: '通信なし', since: null };
  const since = ageText(status.now - last);
  return status.now - last >= RUNNER_STALE_MINUTES * 60_000 ? { tone: 'stale', text: `通信が途絶えています (最後の通信は ${since})`, since } : { tone: 'ok', text: `通信があります (最後の通信は ${since})`, since };
}

type Card = { label: string; value: string; sub: string; tone: 'ok' | 'warn' | 'dim' };

/** ホームのカード: 試合をする PC (実行プログラム)。試合が進むかどうかに関わる */
export function runnerCard(status: AdminStatus, r: ReturnType<typeof runnerState>): Card {
  const label = '試合をする PC';
  if (r.tone === 'none') return { label, value: '未接続', sub: '実行プログラムを動かすと、試合が始まります', tone: 'dim' };
  if (r.tone === 'stale') return { label, value: '応答なし', sub: `最後の通信: ${r.since}。試合が進みません`, tone: 'warn' };
  return { label, value: status.runner.busy ? '試合中' : '待機中', sub: `最後の通信: ${r.since}`, tone: 'ok' };
}

/** ホームのカード: 常設の PC (保守プログラム)。バックアップと自動復元をする。使わなくても、この PC の管理アプリでバックアップを取れる */
export function agentCard(a: ReturnType<typeof agentState>): Card {
  const label = '常設の PC (バックアップ)';
  if (a.tone === 'none') return { label, value: '未使用', sub: 'この PC の管理アプリでも、バックアップを取れます', tone: 'dim' };
  if (a.tone === 'stale') return { label, value: '応答なし', sub: `最後の報告: ${a.since}。バックアップが止まっているかもしれません`, tone: 'warn' };
  return { label, value: '稼働中', sub: `最後の報告: ${a.since}`, tone: 'ok' };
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

/** ホーム: いまのサーバーの状態と、気をつけることを、1 画面で見る */
/** 確認待ちの合計 (対戦の許可・名前の申請・講座の承認) */
function pendingTotal(s: AdminStatus): number {
  return s.reviewCount + s.nameRequestCount + (s.pendingGroupCount ?? 0);
}

/** 確認待ちを開くときの行き先 (件数のあるところ。講座の承認だけなら、確認待ちが自分で選ぶ) */
function requestsDest(s: AdminStatus): Dest {
  if (s.reviewCount > 0) return 'reviews';
  if (s.nameRequestCount > 0) return 'names';
  return (s.pendingGroupCount ?? 0) > 0 ? 'requests' : 'reviews';
}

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
            <button type="button" className="btn" onClick={() => go(requestsDest(s))}>
              確認待ちを見る{pendingTotal(s) > 0 ? ` (${pendingTotal(s)})` : ''}
            </button>
            <button type="button" className="btn" onClick={() => go('people')}>
              参加者を探す
            </button>
            <button type="button" className="btn" onClick={() => go('issue')}>
              コードを発行する
            </button>
          </div>
          <div className="stats">
            {/* 値は短く (数字のカードと並ぶので)。くわしいことは、下の小さい文字に出す */}
            {/* 試合をする PC (実行プログラム) と、常設の PC (保守プログラム) は、別のカードに。止まっているときは、上のバナーにも出る */}
            {/* 確認待ち: 待ちがあるかどうかを、ホームでいつも見えるようにする (スマホの管理画面のホームと同じ。あれば橙) */}
            <Stat
              label="確認待ち"
              value={`${pendingTotal(s)} 件`}
              sub={pendingTotal(s) > 0 ? `対戦の許可 ${s.reviewCount} 人・名前の申請 ${s.nameRequestCount} 件${s.pendingGroupCount ? `・講座の承認 ${s.pendingGroupCount} 件` : ''}` : '待っているものは、ありません'}
              tone={pendingTotal(s) > 0 ? 'warn' : undefined}
              onOpen={() => go(requestsDest(s))}
            />
            <Stat {...runnerCard(s, runner!)} onOpen={() => go('server')} />
            <Stat {...agentCard(agent!)} onOpen={() => go('server')} />
            <Stat label="今日の試合" value={`${s.load.gamesToday} 試合`} sub={`稼働率 ${(s.load.dutyToday * 100).toFixed(1)}% / 平均 ${s.load.avgGameSeconds.toFixed(1)} 秒`} />
            <Stat label="対戦の対象" value={`${s.load.activeEntries} 人`} sub="対戦から外れていない参加者" onOpen={() => go('people')} />
            <Stat label="発行済みのコード" value={`${s.issuedCount} 件`} onOpen={() => go('people')} />
            <Stat label="データの使用量" value={bytesText(s.diskBytes)} sub="エントリー・棋譜・申請・台帳の合計" onOpen={() => go('server')} />
          </div>
          <p className="muted small">確認: {new Date().toLocaleTimeString('ja-JP')}（30 秒ごとに自動で読み直します）</p>
        </>
      ) : null}
    </section>
  );
}
