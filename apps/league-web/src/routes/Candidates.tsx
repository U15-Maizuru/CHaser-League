// マイページの「控え」の欄: 控えの成績・代表とのくらべ (同じ AI との勝ち負け)・代表にする・控えをやめる。
//
// 控えは、組み込みの AI とだけ戦い、順位表にのらない。改良した版を、代表のレーティングに触れずに試すためのもの。
// 持てる数は、管理者が決める (Me.candidateLimit)。0 の人には、控えが残っているときだけ、この欄を出す。

import { useState } from 'react';
import { Modal } from '@blockly-chaser-web/components/Modal';
import { api, type AnchorRecord, type MyEntry } from '../api';
import { dateTime, languageText, ratingText, statusText } from '../format';
import { t, tf } from '../i18n';

const wdl = (r: Pick<AnchorRecord, 'wins' | 'draws' | 'losses'>): string => `${r.wins} / ${r.draws} / ${r.losses}`;

type Ask = { kind: 'promote' | 'withdraw'; entry: MyEntry };

export function Candidates({
  candidates,
  representative,
  limit,
  anchorRecords,
  onChange,
}: {
  candidates: MyEntry[];
  representative: MyEntry | undefined;
  limit: number;
  anchorRecords: Record<string, AnchorRecord[]>;
  onChange: () => void;
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const run = async () => {
    if (!ask) return;
    setBusy(true);
    setError(null);
    try {
      if (ask.kind === 'promote') {
        await api.promoteCandidate(ask.entry.id);
        setDone(t('控えを代表にしました。'));
      } else {
        await api.withdrawCandidate(ask.entry.id);
        setDone(t('控えをやめました。'));
      }
      setAsk(null);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setAsk(null);
    } finally {
      setBusy(false);
    }
  };

  const repRecords = new Map((representative ? (anchorRecords[representative.id] ?? []) : []).map((r) => [r.id, r]));

  return (
    <section className="card league-card" aria-labelledby="mp-cand">
      <h2 className="league-h2" id="mp-cand">
        {t('控え')}
      </h2>
      <p className="league-sub">{t('控えは、組み込みの AI とだけ戦います。順位表にはのりません。代表とくらべて、よかったら代表にしよう。')}</p>
      <p className="league-sub">{limit > 0 ? tf('控えは {n} つまで持てます。', { n: limit }) : t('管理者の設定で、いまは控えの試合をお休みしています。')}</p>
      {done ? (
        <p className="notice league-ok" role="status">
          {done}
        </p>
      ) : null}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {candidates.length === 0 ? (
        <p className="league-sub">{t('いまは、控えはありません。下の「プログラムをエントリーする」で、控えにできます。')}</p>
      ) : (
        <ul className="league-cands">
          {candidates.map((c, i) => {
            const records = anchorRecords[c.id] ?? [];
            return (
              <li key={c.id} className="league-cand">
                <div className="league-current__head">
                  <h3 className="league-h3">{tf('控え {n}', { n: candidates.length - i })}</h3>
                  <span className={`league-badge league-badge--${c.benched ? 'suspended' : c.status}`}>{statusText(c)}</span>
                </div>
                <p className="league-sub">
                  {languageText(c.language)} · {dateTime(c.createdAt)}
                  {c.proxy ? ` ${t('(管理者が代わりにエントリー)')}` : ''}
                </p>
                {c.suspendedReason ? (
                  <p className="notice" role="status">
                    {c.suspendedReason}
                  </p>
                ) : c.benched && limit > 0 ? (
                  <p className="league-sub">{t('管理者の設定で、いまは試合をお休みしています。ほかの控えをやめると、また試合をします。')}</p>
                ) : null}
                {c.progress && !c.benched ? (
                  <p className="league-sub">
                    {tf('AI と {n} 試合しました。', { n: c.games })}
                    {c.progress.state === 'settled' ? t('強さの目安が出ています。') : t('もう少し試合をすると、強さの目安が出ます。')}
                  </p>
                ) : null}
                <dl className="league-stats">
                  <div className="league-stat">
                    <dd className="league-stat__value">{ratingText(c.rating, c.rd)}</dd>
                    <dt className="league-stat__label">{t('レーティング (AI との試合だけ)')}</dt>
                  </div>
                  <div className="league-stat">
                    <dd className="league-stat__value">{c.games}</dd>
                    <dt className="league-stat__label">{t('試合')}</dt>
                  </div>
                  <div className="league-stat">
                    <dd className="league-stat__value">{wdl(c)}</dd>
                    <dt className="league-stat__label">{t('勝ち/引き分け/負け')}</dt>
                  </div>
                </dl>
                {records.length > 0 ? (
                  <table className="league-cand__vs">
                    <caption className="league-sub">{t('同じ AI との成績 (勝ち/引き分け/負け)')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('相手')}</th>
                        <th scope="col">{t('この控え')}</th>
                        <th scope="col">{t('代表')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((r) => {
                        const rep = repRecords.get(r.id);
                        return (
                          <tr key={r.id}>
                            <th scope="row">{r.name}</th>
                            <td>{wdl(r)}</td>
                            <td>{rep ? wdl(rep) : '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="league-sub">{t('まだ対戦していません。')}</p>
                )}
                <div className="league-actions">
                  <button type="button" className="btn btn--primary" disabled={busy} onClick={() => setAsk({ kind: 'promote', entry: c })}>
                    {t('代表にする')}
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => setAsk({ kind: 'withdraw', entry: c })}>
                    {t('控えをやめる')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {ask ? (
        <Modal
          title={ask.kind === 'promote' ? t('この控えを代表にしますか？') : t('この控えをやめますか？')}
          onClose={() => setAsk(null)}
          actions={
            <>
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run()}>
                {ask.kind === 'promote' ? t('代表にする') : t('控えをやめる')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setAsk(null)}>
                {t('もどる')}
              </button>
            </>
          }
        >
          <p>
            {ask.kind === 'promote'
              ? t('この控えが、新しい代表になって、ほかの人とも対戦します。いまの代表のプログラムは、なくなります (レーティングは引き継ぎます)。')
              : t('この控えのプログラムは、なくなります。ファイルに保存してあれば、また控えにできます。')}
          </p>
        </Modal>
      ) : null}
    </section>
  );
}
