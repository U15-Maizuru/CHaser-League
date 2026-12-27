// 参加者の一覧で、行を開いた中 (1 人の対応)。目的ごとに 3 つに分け、それぞれ「いまの状態 → できること」の順に並べる。
//   名前: ニックネームの付け直しと、公開ランキングでの名前
//   参加コード: 状態・期限と、コードの再表示
//   プログラムと対戦: 対戦の状態と、代理のエントリー・許可待ち・対戦から外す

import { CODE_STATUS_TEXT, NICKNAME_SCOPE_TEXT, RANKING_SCOPE_TEXT } from '@league/invite/client';
import { useState } from 'react';
import { candidatesText, dateTime, expiryText, reserveCountText } from '../../format';
import { battleText, hasProgramOf, type PersonRow } from '../peopleLogic';

export function PersonPanel({
  row: r,
  busy,
  shownCode,
  onRename,
  onShowCode,
  onHideCode,
  onToggleHidden,
  onToggleReview,
  onToggleExcluded,
  onTogglePriority,
  onProxy,
  onToggleExpiryLock,
}: {
  row: PersonRow;
  /** この人への操作の途中 (ボタンを押せなくする) */
  busy: boolean;
  /** 「コードを見る」で出したコード (出していなければ null) */
  shownCode: string | null;
  /** ニックネームを付け直す (終わったら、入力を閉じる) */
  onRename: (nickname: string) => Promise<unknown>;
  onShowCode: () => void;
  onHideCode: () => void;
  onToggleHidden: () => void;
  onToggleReview: () => void;
  onToggleExcluded: () => void;
  /** 試合の順番を優先にする・やめる */
  onTogglePriority: () => void;
  onProxy: () => void;
  /** 期限を固定する・外す (主催者が延ばしたり、止めたのを戻したりできなくなる) */
  onToggleExpiryLock: () => void;
}) {
  const p = r.participant;
  const c = r.code;
  const has = hasProgramOf(r);
  /** 直している途中のニックネーム (直していなければ null) */
  const [editing, setEditing] = useState<string | null>(null);
  const canExclude = p !== null && (p.excluded || p.status !== 'retired');
  const canProxy = c !== null && c.status !== 'revoked' && !(p?.excluded ?? false);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* コピーできなくても、画面のコードを写せばよい */
    }
  };

  return (
    <div className="person">
      <section className="person__part" aria-label="名前">
        <h4>名前</h4>
        {editing !== null ? (
          <div className="inline">
            <input className="input" value={editing} maxLength={16} autoFocus onChange={(e) => setEditing(e.target.value)} aria-label="新しいニックネーム" />
            <button type="button" className="btn btn--primary" disabled={busy || editing.trim() === '' || editing.trim() === r.nickname} onClick={() => void onRename(editing).then(() => setEditing(null))}>
              保存
            </button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              やめる
            </button>
          </div>
        ) : (
          <>
            <dl className="facts">
              <dt>ニックネーム</dt>
              <dd>{r.nickname}</dd>
              <dt>順位表</dt>
              <dd>{p ? RANKING_SCOPE_TEXT[p.rankingScope] : '—'}</dd>
              <dt>ニックネームを見せる人</dt>
              <dd>{p ? NICKNAME_SCOPE_TEXT[p.nicknameScope] : '—'}</dd>
              <dt>公開での名前</dt>
              <dd>{p ? `${p.publicName}${p.hidden ? ' (管理者がニックネームを止めている)' : ''}` : '—'}</dd>
            </dl>
            <div className="inline">
              {c ? (
                <button type="button" className="btn" disabled={busy} onClick={() => setEditing(r.nickname)}>
                  名前を直す
                </button>
              ) : null}
              {p ? (
                <button type="button" className={p.hidden ? 'btn' : 'btn btn--warn'} disabled={busy} onClick={onToggleHidden}>
                  {p.hidden ? '公開ランキングに名前を出す' : '公開ランキングに名前を出さない'}
                </button>
              ) : null}
            </div>
          </>
        )}
      </section>

      <section className="person__part" aria-label="参加コード">
        <h4>参加コード</h4>
        {c ? (
          <>
            <dl className="facts">
              <dt>状態</dt>
              <dd>
                <span className={`status status--${c.status}`}>{CODE_STATUS_TEXT[c.status]}</span>
              </dd>
              {c.provisionalExpiresAt !== undefined ? (
                <>
                  <dt>仮IDの期限</dt>
                  <dd>{expiryText(c.provisionalExpiresAt)} (名前が決まると、なくなります)</dd>
                  <dt>コードの期限</dt>
                  <dd>{expiryText(c.expiresAt)}</dd>
                </>
              ) : (
                <>
                  <dt>有効期限</dt>
                  <dd>{expiryText(c.expiresAt)}</dd>
                </>
              )}
              {c.stopped ? (
                <>
                  <dt>止めている</dt>
                  <dd className="warn">主催者が停止しています (期限を延ばすと、また使えます)</dd>
                </>
              ) : null}
              {c.expiryLocked ? (
                <>
                  <dt>期限の固定</dt>
                  <dd>固定しています (主催者は、延ばしたり、停止を解除したりできません)</dd>
                </>
              ) : null}
              <dt>通し番号</dt>
              <dd>
                {c.serial} (発行: {dateTime(c.issuedAt)})
              </dd>
            </dl>
            {shownCode !== null ? (
              <div className="inline">
                <span className="code code--big">{shownCode}</span>
                <button type="button" className="btn" onClick={() => void copy(shownCode)}>
                  コピー
                </button>
                <button type="button" className="btn" onClick={onHideCode}>
                  隠す
                </button>
              </div>
            ) : (
              <div className="inline">
                <button type="button" className="btn" disabled={busy} onClick={onShowCode}>
                  コードを見る
                </button>
                {c.status !== 'revoked' ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    title={c.expiryLocked ? '主催者が、この人の期限を変えられるようにします' : '主催者が、この人の期限を延ばしたり、止めたのを戻したりできないようにします (止めることはできます)'}
                    onClick={onToggleExpiryLock}
                  >
                    {c.expiryLocked ? '期限の固定を外す' : '期限を固定する'}
                  </button>
                ) : null}
              </div>
            )}
          </>
        ) : (
          <p className="muted">このサーバーの台帳に、コードの記録がありません。</p>
        )}
      </section>

      <section className="person__part" aria-label="プログラムと対戦">
        <h4>プログラムと対戦</h4>
        <dl className="facts">
          <dt>対戦</dt>
          <dd>
            {battleText(p)}
            {p?.priority ? <div className="muted small">試合を優先中 (順位が落ち着くと、自動で終わります)</div> : p?.waiting ? <div className="muted small">試合を待っています</div> : null}
          </dd>
          {p?.excluded && (p.excludedNote || p.excludedMessage) ? (
            <>
              <dt>外したわけ</dt>
              <dd>
                {p.excludedNote ? <div>メモ: {p.excludedNote}</div> : null}
                <div className="muted small">本人に見せる文: {p.excludedMessage ?? '管理者が、対戦をお休みにしています (決まった文)'}</div>
              </dd>
            </>
          ) : null}
          <dt>プログラム</dt>
          <dd>{has === undefined ? '—' : has ? 'あり' : 'なし'}</dd>
          {p ? (
            <>
              <dt>レーティング</dt>
              <dd>
                {p.rating} ({p.games} 試合)
              </dd>
            </>
          ) : null}
          <dt>控え</dt>
          <dd>
            {p?.candidateLimit !== undefined ? reserveCountText(p.candidates?.length ?? 0, p.candidateLimit) : c?.candidates !== undefined ? candidatesText(c.candidates) : '—'}
            {c?.candidates !== undefined ? <span className="muted small"> (この人だけの設定)</span> : null}
            {p?.candidates && p.candidates.length > 0 ? (
              <ul className="plain">
                {p.candidates.map((cand) => (
                  <li key={cand.id}>
                    {dateTime(cand.createdAt)} ・ レーティング {cand.rating} ({cand.games} 試合 ・ {cand.wins} / {cand.draws} / {cand.losses})
                    {cand.benched ? <span className="muted small"> ・ 数の上限を超えているので、お休み</span> : cand.status === 'suspended' ? <span className="muted small"> ・ お休み</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </dd>
        </dl>
        <div className="inline">
          {canProxy ? (
            <button type="button" className="btn" disabled={busy} title="本人の許可を得て預かったプログラムを、代わりにエントリーする" onClick={onProxy}>
              代理でエントリー
            </button>
          ) : null}
          {c && (p?.priority || p?.waiting) ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              title={p.priority ? 'ほかの人と同じ順番に戻します' : 'この人の試合を、先に行います。1 日の試合数の上限と、レーティングの計算は変わりません。控えの試合には効きません'}
              onClick={onTogglePriority}
            >
              {p.priority ? '優先をやめる' : '試合を優先する'}
            </button>
          ) : null}
          {p !== null && !p.excluded && p.status !== 'retired' ? (
            <button
              type="button"
              className={p.underReview ? 'btn btn--primary' : 'btn'}
              disabled={busy}
              title={p.underReview ? 'ほかの参加者とも対戦し、順位表にのる' : '組み込みの AI とだけ対戦し、順位表から外れる'}
              onClick={onToggleReview}
            >
              {p.underReview ? '対戦を許可' : '対戦の許可を取り消す'}
            </button>
          ) : null}
          {canExclude ? (
            <button type="button" className={p.excluded ? 'btn' : 'btn btn--warn'} disabled={busy} onClick={onToggleExcluded}>
              {p.excluded ? '対戦に戻す' : '対戦から外す'}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
