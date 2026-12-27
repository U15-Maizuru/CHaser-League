import type { AdminStatus } from '../../shared/ipc';
import { Banner, PageHead } from '../components/Card';
import { useLeagueSettings, useServerStatus } from '../hooks';
import { bytesText } from '../format';
import type { Dest } from '../nav';
import { Alerts } from './home/Alerts';
import { BackupCard } from './home/BackupCard';
import { MatchCard } from './home/MatchCard';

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

/** ホーム: 気をつけること・確認待ち・試合・バックアップを、1 画面で見る */
export function DashboardPage({ refreshKey, go }: { refreshKey: number; go: (p: Dest) => void }) {
  const status = useServerStatus(refreshKey, 60_000);
  const settings = useLeagueSettings(60_000);
  const s = status.value;
  const pending = s ? pendingTotal(s) : 0;

  return (
    <section>
      <PageHead title="ホーム">
        <button type="button" className="btn" onClick={() => go('people')}>
          参加者を探す
        </button>
        <button type="button" className="btn" onClick={() => go('issue')}>
          コードを発行する
        </button>
        <button type="button" className="btn" onClick={() => void Promise.all([status.reload(), settings.reload()])}>
          読み直す
        </button>
      </PageHead>
      {status.error ? <Banner tone="error">{status.error}</Banner> : null}
      {s ? (
        <>
          <Alerts status={s} settings={settings.value} />
          {/* 確認待ち: 待ちがないときも、ないことが見えるように出す。あれば橙にして、ボタンを付ける */}
          <div className={pending > 0 ? 'card todo todo--on' : 'card todo'}>
            <h3>確認待ち</h3>
            <span className="card__value">{pending} 件</span>
            <span className="muted">
              {pending > 0
                ? [s.reviewCount > 0 ? `対戦の許可 ${s.reviewCount} 人` : '', s.nameRequestCount > 0 ? `名前の申請 ${s.nameRequestCount} 件` : '', s.pendingGroupCount ? `講座の承認 ${s.pendingGroupCount} 件` : ''].filter(Boolean).join('・')
                : '待っているものは、ありません'}
            </span>
            {pending > 0 ? (
              <button type="button" className="btn btn--primary" onClick={() => go(requestsDest(s))}>
                確認する
              </button>
            ) : null}
          </div>
          <div className="home-cards">
            <MatchCard s={s} go={go} />
            <BackupCard s={s} go={go} />
          </div>
          <p className="home-foot">
            <span>対戦の対象 {s.load.activeEntries} 人</span>
            <span>発行済みのコード {s.issuedCount} 件</span>
            <span>データの使用量 {bytesText(s.diskBytes)}</span>
            <span>確認: {new Date().toLocaleTimeString('ja-JP')} (1 分ごとに自動で読み直します)</span>
          </p>
        </>
      ) : null}
    </section>
  );
}
