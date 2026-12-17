// 許可待ち: 強い警告で試合を止めた人・運営の人が許可を取り消した人 (運営の人が見る)。一般参加で入って、自動の許可を待っている人は、
// 見なくてよいので、たたんで出す (開くと、同じ形で並び、先に許可できる。PC の管理アプリと同じ)。
// プログラムを読んで、よければ対戦を許可する (ほかの参加者とも対戦し、順位表にのる)。「エラー」「警告」は、管理の画面の中だけの言葉。

import { useState, type ReactNode } from 'react';
import { FLAG_LEVEL_TEXT, REVIEW_CAUSE_TEXT, SELF_JOIN, entryLanguageText as languageText, splitReviews } from '@league/invite/client';
import { api, type ReviewView } from './api';
import { agoText } from './format';
import { Confirm, ErrorBox, Loading, Sheet, useAction, useLoad } from './ui';

/** 警告 (エラーではない印) が付いているか。付いていれば、カードの左端に橙の線を引く (名前の申請と同じ) */
const hasWarning = (r: ReviewView): boolean => r.flags.some((f) => f.level === 'warning');

export function Reviews({ onChanged }: { onChanged: () => void }): ReactNode {
  const list = useLoad(() => api.reviews(), 30_000);
  const [approving, setApproving] = useState<ReviewView | null>(null);
  const [reading, setReading] = useState<ReviewView | null>(null);
  const now = Date.now();
  const { attention: items, waiting } = splitReviews(list.data?.reviews ?? []);
  const card = (r: ReviewView): ReactNode => <ReviewCard key={r.serial} review={r} now={now} onRead={() => setReading(r)} onApprove={() => setApproving(r)} />;

  return (
    <>
      <p className="muted small">強い警告で試合を止めた人と、運営の人が許可を取り消した人です。プログラムを読んで、よければ対戦を許可してください。</p>
      <ErrorBox message={list.error} />
      {list.data ? (
        <p className="muted small">
          {`許可待ち ${items.length} 人 (警告あり ${items.filter(hasWarning).length} 人)`}
          {waiting.length > 0 ? `・自動の許可を待っている人 ${waiting.length} 人` : ''}
        </p>
      ) : null}
      {!list.data ? (
        list.error ? null : (
          <Loading />
        )
      ) : (
        <>
          {items.length === 0 ? <p className="muted center">許可を待っている人は、いません</p> : items.map(card)}
          {waiting.length > 0 ? (
            <details className="fold">
              <summary>一般参加で入って、自動の許可を待っている人 ({waiting.length} 人)</summary>
              <p className="muted small">
                見なくてかまいません。入って {SELF_JOIN.autoOkAfterHours} 時間たち、AI と {SELF_JOIN.autoOkGames} 試合して強い警告が出なければ、自動で許可されます。先に許可することもできます。
              </p>
              {waiting.map(card)}
            </details>
          ) : null}
        </>
      )}

      {reading ? <SourceSheet review={reading} onClose={() => setReading(null)} /> : null}
      {approving ? (
        <ApproveSheet
          review={approving}
          onClose={() => setApproving(null)}
          onDone={() => {
            setApproving(null);
            void list.reload();
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

/** 許可待ちの 1 人 (名前・わけ・プログラム・AI との成績・印と、プログラムを見る・許可) */
function ReviewCard({ review: r, now, onRead, onApprove }: { review: ReviewView; now: number; onRead: () => void; onApprove: () => void }): ReactNode {
  return (
    <article className={hasWarning(r) ? 'card card--warn' : 'card'}>
      <div className="name" style={{ fontSize: 20, fontWeight: 700, overflowWrap: 'anywhere' }}>
        {r.nickname ?? r.codename}
        {r.nickname === null ? <span className="muted small"> (仮ID)</span> : null}
      </div>
      <div className="muted small">
        {REVIEW_CAUSE_TEXT[r.cause]}・{agoText(r.since, now)}・{r.groupName}
      </div>
      <p className="small" style={{ margin: '6px 0' }}>
        {r.entry ? `${languageText(r.entry.language)}・AI と ${r.entry.games} 試合 (${r.entry.wins} 勝 ${r.entry.losses} 敗 ${r.entry.draws} 分)` : 'まだエントリーしていません'}
        {r.candidates && r.candidates.length > 0 ? `・ほかに、代表の候補 ${r.candidates.length} つ` : ''}
      </p>
      {r.flags.slice(0, 3).map((f, i) => (
        <p key={i} className={f.level === 'warning' ? 'warn' : 'muted small'}>
          {FLAG_LEVEL_TEXT[f.level]}: {f.detail}
        </p>
      ))}
      <div className="row">
        <button type="button" className="btn" disabled={r.entry === null} onClick={onRead}>
          プログラムを見る
        </button>
        <button type="button" className="btn primary" onClick={onApprove}>
          許可
        </button>
      </div>
    </article>
  );
}

function SourceSheet({ review, onClose }: { review: ReviewView; onClose: () => void }): ReactNode {
  // 読むプログラム (undefined は代表。候補も組み込みの AI と戦うので、読めるようにする)
  const [entryId, setEntryId] = useState<string | undefined>(undefined);
  const candidates = review.candidates ?? [];
  return (
    <Sheet title={`${review.nickname ?? review.codename} のプログラム`} onClose={onClose}>
      {candidates.length > 0 ? (
        <div className="row">
          <button type="button" className={entryId === undefined ? 'btn primary' : 'btn'} onClick={() => setEntryId(undefined)}>
            代表
          </button>
          {candidates.map((c, i) => (
            <button key={c.id} type="button" className={entryId === c.id ? 'btn primary' : 'btn'} onClick={() => setEntryId(c.id)}>
              候補 {candidates.length - i}
            </button>
          ))}
        </div>
      ) : null}
      <SourceBody key={entryId ?? ''} serial={review.serial} entryId={entryId} />
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Sheet>
  );
}

function SourceBody({ serial, entryId }: { serial: number; entryId: string | undefined }): ReactNode {
  const source = useLoad(() => api.reviewSource(serial, entryId));
  return (
    <>
      <ErrorBox message={source.error} />
      {!source.data ? source.error ? null : <Loading /> : <pre className="source">{source.data.program?.source ?? (entryId ? 'この候補のプログラムは、もうありません' : 'まだエントリーしていません')}</pre>}
    </>
  );
}

function ApproveSheet({ review, onClose, onDone }: { review: ReviewView; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const warnings = review.flags.filter((f) => f.level === 'warning').length; // 件数を文にも出すので、hasWarning は使わない
  return (
    <Confirm
      title="対戦を許可しますか"
      message={
        <>
          <p style={{ margin: '0 0 6px' }}>
            <strong>{review.nickname ?? review.codename}</strong> は、ほかの参加者とも対戦し、順位表にのります。
          </p>
          {warnings > 0 ? <p className="warn">警告が {warnings} 件あります。プログラムを読んでから許可してください</p> : null}
        </>
      }
      okLabel="対戦を許可する"
      busy={act.busy}
      error={act.error}
      onOk={() => void act.run(() => api.approveReview(review.serial)).then((r) => r && onDone())}
      onClose={onClose}
    />
  );
}
