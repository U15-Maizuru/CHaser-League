// 参加者の一覧から出す確認の画面: 対戦から外す (メモと本人に見せる文を書く)・失効させる

import { useState } from 'react';
import type { IssuedView } from '../../../shared/ipc';
import { ConfirmDialog } from '../../components/ConfirmDialog';

/** 失効の確認に、名前を並べる人数 (それより多いときは、「ほか N 人」) */
const NAMES_SHOWN = 12;

/** 対戦から外す。運営の人だけのメモと、本人に見せる文を書いてから外す */
export function ExcludeDialog({ nickname, onConfirm, onCancel }: { nickname: string; onConfirm: (input: { note: string; message: string }) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  return (
    <ConfirmDialog title={`「${nickname}」を、対戦から外しますか？`} confirmLabel="外す" level="warn" onConfirm={() => onConfirm({ note: note.trim(), message: message.trim() })} onCancel={onCancel}>
      <p>対戦とランキングから外します。外している間は、エントリーし直しもできません。「対戦に戻す」で戻せます。</p>
      <label className="field">
        <span>運営の人だけのメモ (本人には見えません)</span>
        <textarea className="input textarea" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="field">
        <span>本人に見せる文 (書かなければ「運営の人が、対戦をお休みにしています」)</span>
        <textarea className="input textarea" rows={2} maxLength={200} value={message} placeholder="運営の人が、対戦をお休みにしています" onChange={(e) => setMessage(e.target.value)} />
      </label>
    </ConfirmDialog>
  );
}

/**
 * 失効の確認。失効は、その人のプログラムも消す (対戦とランキングからも外れる。元に戻せない)。起きることを見せてから行う。
 * すでに失効した人は、残っているプログラムだけを消す
 */
export function RevokeDialog({ rows, busy, onConfirm, onCancel }: { rows: readonly IssuedView[]; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const leftovers = rows.filter((c) => c.status === 'revoked').length;
  const onlyLeftovers = rows.length > 0 && leftovers === rows.length;
  /** プログラムが残っている人の数 */
  const programs = rows.filter((c) => c.hasProgram).length;
  return (
    <ConfirmDialog
      title={onlyLeftovers ? `${rows.length} 人のプログラムを消しますか？` : `${rows.length} 件のコードを失効させますか？`}
      confirmLabel={onlyLeftovers ? 'プログラムを消す' : '失効させて、プログラムを消す'}
      level="danger"
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p className="dialog__names">
        {rows
          .slice(0, NAMES_SHOWN)
          .map((c) => c.nickname)
          .join('、')}
        {rows.length > NAMES_SHOWN ? ` ほか ${rows.length - NAMES_SHOWN} 人` : ''}
      </p>
      <ul>
        {onlyLeftovers ? null : <li>参加コードが使えなくなります。ログインしている人も、すぐに使えなくなります。</li>}
        <li>エントリーしたプログラム ({programs} 件) を、サーバーから消します。対戦とランキングからも外れます。</li>
        <li>
          <strong>元に戻せません。</strong>消したプログラムは、戻せません。
        </li>
        <li>レーティング・勝敗の数・ニックネームは、試合の記録が期限で消えるまで (既定は 14 日 + 1 日) 残り、そのあと、この人の分が、自動で完全に消えます。</li>
        <li>この PC に取ったバックアップに入っている分は、消えません。</li>
      </ul>
      {leftovers > 0 && !onlyLeftovers ? <p className="muted">このうち {leftovers} 件は、すでに失効済みで、残っているプログラムだけを消します。</p> : null}
    </ConfirmDialog>
  );
}
