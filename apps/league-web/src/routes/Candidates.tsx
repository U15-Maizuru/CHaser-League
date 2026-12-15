// マイページの「代表の候補」の欄: 候補の成績・代表とのくらべ (同じ AI との勝ち負け)・代表にする・候補をやめる。
//
// 候補は、組み込みの AI とだけ戦い、順位表にのらない。改良した版を、代表のレーティングに触れずに試すためのもの。
// 持てる数は、運営の人が決める (Me.candidateLimit)。0 の人には、候補が残っているときだけ、この欄を出す。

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
        setDone(t('候補を代表にしました。'));
      } else {
        await api.withdrawCandidate(ask.entry.id);
        setDone(t('候補をやめました。'));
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
        {t('代表の候補')}
      </h2>
      <p className="league-sub">{t('候補は、組み込みの AI とだけ戦います。順位表にはのりません。代表とくらべて、よかったら代表にしよう。')}</p>
      <p className="league-sub">{limit > 0 ? tf('候補は {n} つまで持てます。', { n: limit }) : t('運営の人の設定で、いまは候補の試合をお休みしています。')}</p>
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
        <p className="league-sub">{t('いまは、候補はありません。下の「プログラムをエントリーする」で、候補にできます。')}</p>
      ) : (
        <ul className="league-cands">
          {candidates.map((c, i) => {
            const records = anchorRecords[c.id] ?? [];
            return (
              <li key={c.id} className="league-cand">
                <div className="league-current__head">
                  <h3 className="league-h3">{tf('候補 {n}', { n: candidates.length - i })}</h3>
                  <span className={`league-badge league-badge--${c.benched ? 'suspended' : c.status}`}>{statusText(c)}</span>
                </div>
                <p className="league-sub">
                  {languageText(c.language)} · {dateTime(c.createdAt)}
                  {c.proxy ? ` ${t('(運営の人が代わりにエントリー)')}` : ''}
                </p>
                {c.suspendedReason ? (
                  <p className="notice" role="status">
                    {c.suspendedReason}
                  </p>
                ) : c.benched && limit > 0 ? (
                  <p className="league-sub">{t('運営の人の設定で、いまは試合をお休みしています。ほかの候補をやめると、また試合をします。')}</p>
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
                        <th scope="col">{t('この候補')}</th>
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
                    {t('候補をやめる')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {ask ? (
        <Modal
          title={ask.kind === 'promote' ? t('この候補を代表にしますか？') : t('この候補をやめますか？')}
          onClose={() => setAsk(null)}
          actions={
            <>
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run()}>
                {ask.kind === 'promote' ? t('代表にする') : t('候補をやめる')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setAsk(null)}>
                {t('もどる')}
              </button>
            </>
          }
        >
          <p>
            {ask.kind === 'promote'
              ? t('この候補が、新しい代表になって、ほかの人とも対戦します。いまの代表のプログラムは、なくなります (レーティングは引き継ぎます)。')
              : t('この候補のプログラムは、なくなります。ファイルに保存してあれば、また候補にできます。')}
          </p>
        </Modal>
      ) : null}
    </section>
  );
}
