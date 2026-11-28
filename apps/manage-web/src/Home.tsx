// ホーム: 状況 (確認待ち・実行プログラム・今日の負荷・期限) と、試合の一時停止・お知らせ。

import { useState, type ReactNode } from 'react';
import { api, type StatusBody } from './api';
import { agoText, jstShort, leftText } from './format';
import type { Tab } from './route';
import { Confirm, ErrorBox, Loading, Sheet, useAction, type Loaded } from './ui';

/** 実行プログラムから、この時間 (分) 問い合わせがなければ、止まっているとみなす (通知の決まりと同じ) */
const RUNNER_STALE_MIN = 10;

const NOTICE_HOURS = [
  { label: '1 時間', hours: 1 },
  { label: '6 時間', hours: 6 },
  { label: '1 日', hours: 24 },
  { label: '消すまで', hours: undefined },
] as const;

export function Home({ load, go }: { load: Loaded<StatusBody>; go: (tab: Tab) => void }): ReactNode {
  const [confirmPause, setConfirmPause] = useState(false);
  const [editNotice, setEditNotice] = useState(false);
  const act = useAction();

  if (!load.data) return load.error ? <ErrorBox message={load.error} /> : <Loading />;
  const { status: st, notice } = load.data;
  const sinceRunner = st.runner.lastSeenAt === null ? null : (st.now - st.runner.lastSeenAt) / 60_000;
  const runnerStale = sinceRunner !== null && sinceRunner >= RUNNER_STALE_MIN;

  const togglePause = async (): Promise<void> => {
    const r = await act.run(() => api.setPaused(!st.paused));
    if (r) {
      load.set(r);
      setConfirmPause(false);
    }
  };

  return (
    <>
      <ErrorBox message={load.error} />

      <button type="button" className="card item" style={{ width: '100%' }} onClick={() => go('reviews')}>
        <span className="grow">
          <span className="muted small">確認待ち</span>
          <br />
          <span className="big num">{st.reviewCount + st.nameRequestCount}</span> <span className="muted">件</span>
          {st.reviewCount + st.nameRequestCount > 0 ? (
            <span className="muted small">
              {' '}
              (プログラム {st.reviewCount}・名前 {st.nameRequestCount})
            </span>
          ) : null}
        </span>
        <span className="muted">{st.reviewCount + st.nameRequestCount > 0 ? '確認する ›' : '›'}</span>
      </button>

      <section className="card">
        <h2>試合</h2>
        <p style={{ margin: 0 }}>
          <span className={`badge ${st.paused ? 'bad' : 'ok'}`}>{st.paused ? '一時停止中' : '動いています'}</span>
        </p>
        <div className="row">
          <button type="button" className={`btn ${st.paused ? 'primary' : ''}`} onClick={() => setConfirmPause(true)}>
            {st.paused ? '再開する' : '一時停止する'}
          </button>
        </div>
      </section>

      <section className="card">
        <h2>実行プログラム (試合をするマシン)</h2>
        {runnerStale ? <p className="warn">{Math.floor(sinceRunner ?? 0)} 分、問い合わせがありません。止まっているかもしれません</p> : null}
        <dl className="kv">
          <dt>最後の問い合わせ</dt>
          <dd>{agoText(st.runner.lastSeenAt, st.now)}</dd>
          <dt>名前</dt>
          <dd>{st.runner.runnerId ?? '—'}</dd>
          <dt>いま</dt>
          <dd>{st.runner.busy ? '試合中' : '待機中'}</dd>
          <dt>保守プログラム</dt>
          <dd>{agoText(st.agent.lastSeenAt, st.now)}</dd>
        </dl>
      </section>

      <section className="card">
        <h2>今日</h2>
        <dl className="kv">
          <dt>試合の数</dt>
          <dd className="num">{st.load.gamesToday} 試合</dd>
          <dt>実行環境の使用</dt>
          <dd className="num">{Math.round(st.load.dutyToday * 100)}%</dd>
          <dt>対戦の対象の人数</dt>
          <dd className="num">{st.load.activeEntries} 人</dd>
        </dl>
      </section>

      <section className="card">
        <h2>受付と公開</h2>
        <dl className="kv">
          <dt>一般参加の受付</dt>
          <dd>
            {st.joinPausedUntil !== null ? '強い警告が出たので止めています' : st.joinOpen ? '受付中' : '閉じています'}
            {st.joinPausedUntil !== null ? ` (${leftText(st.joinPausedUntil, st.now)})` : st.expires.join !== null ? ` (${leftText(st.expires.join, st.now)})` : ''}
          </dd>
          <dt>ランキングの公開</dt>
          <dd>{st.expires.publicRanking !== null ? `公開中 (${leftText(st.expires.publicRanking, st.now)})` : '—'}</dd>
        </dl>
        <p className="muted small" style={{ marginBottom: 0 }}>
          期限の変更は、PC の管理アプリで行います。
        </p>
      </section>

      <section className="card">
        <h2>お知らせ (リーグの画面の上に出ます)</h2>
        {notice ? (
          <>
            <p style={{ margin: '0 0 4px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{notice.text}</p>
            <p className="muted small" style={{ margin: 0 }}>
              {notice.until === null ? '消すまで表示' : `${jstShort(notice.until)} まで表示`}
            </p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            出していません
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={() => setEditNotice(true)}>
            {notice ? '変える・消す' : 'お知らせを出す'}
          </button>
        </div>
      </section>

      {confirmPause ? (
        <Confirm
          title={st.paused ? '試合を再開しますか' : '試合を一時停止しますか'}
          message={st.paused ? '実行プログラムに、新しい試合を渡します。' : '新しい試合を渡さなくなります。いま動いている試合は、最後まで続きます。'}
          okLabel={st.paused ? '再開する' : '一時停止する'}
          busy={act.busy}
          error={act.error}
          onOk={() => void togglePause()}
          onClose={() => {
            setConfirmPause(false);
            act.clear();
          }}
        />
      ) : null}

      {editNotice ? (
        <NoticeSheet
          current={notice?.text ?? ''}
          onDone={(r) => {
            if (r) load.set(r);
            setEditNotice(false);
          }}
        />
      ) : null}
    </>
  );
}

function NoticeSheet({ current, onDone }: { current: string; onDone: (r: StatusBody | null) => void }): ReactNode {
  const [text, setText] = useState(current);
  const [hours, setHours] = useState<number | undefined>(undefined);
  const act = useAction();
  const save = async (value: string): Promise<void> => {
    const r = await act.run(() => api.setNotice(value, value === '' ? undefined : hours));
    if (r) onDone(r);
  };
  return (
    <Sheet title="お知らせ" onClose={() => onDone(null)}>
      <label className="field" htmlFor="notice-text">
        文 (200 文字まで。個人の情報は書かないでください)
      </label>
      <textarea id="notice-text" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      <label className="field" htmlFor="notice-hours">
        表示する時間
      </label>
      <select id="notice-hours" value={hours === undefined ? '' : String(hours)} onChange={(e) => setHours(e.target.value === '' ? undefined : Number(e.target.value))}>
        {NOTICE_HOURS.map((h) => (
          <option key={h.label} value={h.hours === undefined ? '' : String(h.hours)}>
            {h.label}
          </option>
        ))}
      </select>
      <ErrorBox message={act.error} />
      <div className="row">
        {current ? (
          <button type="button" className="btn danger" onClick={() => void save('')} disabled={act.busy}>
            消す
          </button>
        ) : null}
        <button type="button" className="btn primary" onClick={() => void save(text)} disabled={act.busy || text.trim() === ''}>
          {act.busy ? '保存中…' : '出す'}
        </button>
      </div>
    </Sheet>
  );
}
