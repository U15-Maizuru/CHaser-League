// 確かめ待ち: 強い警告で試合を止めた人・運営の人が戻した人 (運営の人が見る)。一般参加で入って、自動 OK を待っている人は、数だけ出す。
// プログラムを読んで、よければ OK を出す (ほかの参加者とも対戦し、順位表にのる)。「エラー」「警告」は、管理の画面の中だけの言葉。

import { useState, type ReactNode } from 'react';
import { api, type FlagView, type ReviewView } from './api';
import { agoText } from './format';
import { Confirm, ErrorBox, Loading, Sheet, useAction, useLoad } from './ui';

const CAUSE_TEXT: Record<ReviewView['cause'], string> = { join: '一般参加', warning: '強い警告で、試合を止めた', manual: '運営の人が戻した' };
const LEVEL_TEXT: Record<FlagView['level'], string> = { error: 'エラー', warning: '警告' };
const languageText = (l: string | null): string => (l === 'python' ? 'Python' : l === 'javascript' ? 'Blockly' : '—');

export function Reviews({ onChanged }: { onChanged: () => void }): ReactNode {
  const list = useLoad(() => api.reviews(), 30_000);
  const [approving, setApproving] = useState<ReviewView | null>(null);
  const [reading, setReading] = useState<ReviewView | null>(null);
  const now = Date.now();
  const all = list.data?.reviews ?? [];
  const items = all.filter((r) => r.cause !== 'join');
  const waiting = all.length - items.length;

  return (
    <>
      <p className="muted small">強い警告で試合を止めた人と、運営の人が戻した人です。プログラムを読んで、よければ OK を出してください。</p>
      {waiting > 0 ? <p className="muted small">一般参加で入って、自動 OK を待っている人: {waiting} 人 (見なくてかまいません。PC の管理アプリで見られます)</p> : null}
      <ErrorBox message={list.error} />
      {!list.data ? (
        list.error ? null : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <p className="muted center">確認を待っている人は、いません</p>
      ) : (
        items.map((r) => (
          <article key={r.serial} className="card">
            <div className="name" style={{ fontSize: 20, fontWeight: 700, overflowWrap: 'anywhere' }}>
              {r.nickname ?? r.codename}
              {r.nickname === null ? <span className="muted small"> (仮ID)</span> : null}
            </div>
            <div className="muted small">
              {CAUSE_TEXT[r.cause]}・{agoText(r.since, now)}
            </div>
            <p className="small" style={{ margin: '6px 0' }}>
              {r.entry ? `${languageText(r.entry.language)}・AI と ${r.entry.games} 試合 (${r.entry.wins} 勝 ${r.entry.losses} 敗 ${r.entry.draws} 分)` : 'まだエントリーしていません'}
            </p>
            {r.flags.slice(0, 3).map((f, i) => (
              <p key={i} className={f.level === 'warning' ? 'warn' : 'muted small'}>
                {LEVEL_TEXT[f.level]}: {f.detail}
              </p>
            ))}
            <div className="row">
              <button type="button" className="btn" disabled={r.entry === null} onClick={() => setReading(r)}>
                プログラムを見る
              </button>
              <button type="button" className="btn primary" onClick={() => setApproving(r)}>
                OK
              </button>
            </div>
          </article>
        ))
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

function SourceSheet({ review, onClose }: { review: ReviewView; onClose: () => void }): ReactNode {
  const source = useLoad(() => api.reviewSource(review.serial));
  return (
    <Sheet title={`${review.nickname ?? review.codename} のプログラム`} onClose={onClose}>
      <ErrorBox message={source.error} />
      {!source.data ? source.error ? null : <Loading /> : <pre className="source">{source.data.program?.source ?? 'まだエントリーしていません'}</pre>}
      <div className="row">
        <button type="button" className="btn" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Sheet>
  );
}

function ApproveSheet({ review, onClose, onDone }: { review: ReviewView; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const warnings = review.flags.filter((f) => f.level === 'warning').length;
  return (
    <Confirm
      title="OK を出しますか"
      message={
        <>
          <p style={{ margin: '0 0 6px' }}>
            <strong>{review.nickname ?? review.codename}</strong> は、ほかの参加者とも対戦し、順位表にのります。
          </p>
          {warnings > 0 ? <p className="warn">警告が {warnings} 件あります。プログラムを読んでから OK を出してください</p> : null}
        </>
      }
      okLabel="OK を出す"
      busy={act.busy}
      error={act.error}
      onOk={() => void act.run(() => api.approveReview(review.serial)).then((r) => r && onDone())}
      onClose={onClose}
    />
  );
}
