import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type EntryProgress, type Me, type MyEntry, type NicknameScope, type PairSummary, type Profile, type RankingScope } from '../api';
import { Candidates } from './Candidates';
import { dateTime, languageText, ratingText, reasonText, statusText } from '../format';
import { currentLang, t, tf } from '../i18n';
import { LoginBadge } from './LoginBadge';
import { LogoutButton } from './LogoutButton';
import { NicknameForm } from './NicknameForm';
import { VisibilityForm } from './VisibilityForm';

/** 選べるファイル (convert.ts と同じ)。変換の部品 (Blockly、約 1MB) は、出すときにだけ読み込む */
const ACCEPT = '.blch,.json,.xml,.js,.py';

/** いまのプログラム: 数字を大きく見せる (勝ち/引き分け/負けは、ランキングと同じ並び) */
/** 順位のタイルの下に添える説明: 順位表にのせていない人には、見えている順位が「のせていたら」の順位だとわかるように */
function unlistedNote(entry: MyEntry, ranking: RankingScope): string | null {
  if (ranking === 'none' && (entry.rank || entry.groupRank)) return t('順位表にはのせていません。のせていたら、この順位です。');
  if (ranking === 'group' && entry.rank) return t('みんなの順位表にはのせていません。「みんなの中で」は、のせていたらの順位です。');
  return null;
}

/** 順位の状態。「確定」とは書かない (新しいプログラムが上や下に入ると、順位は動くため) */
function progressText(p: EntryProgress): string {
  switch (p.state) {
    case 'placement':
      return tf('あと {n} 試合で、順位がつきます。', { n: p.gamesLeft });
    case 'fresh':
      return t('新しいプログラムで試合をしています。順位は、これから変わります。');
    case 'moving':
      return t('順位は、まだ動きます。');
    case 'settled':
      return t('順位は、落ち着いています。');
  }
}

/** 許可待ちの人に見せる文 (理由は言わない。いまどうなっているかだけ)。stopped: 試合を止めている */
function ReviewNote({ stopped }: { stopped: boolean }) {
  return <p className="league-sub">{stopped ? t('いまは、対戦をお休みしています。管理者が確かめたら、また対戦します。') : t('いまは、組み込みの AI と対戦しています。ほかの人と対戦するまで、もう少し待ってね。')}</p>;
}

/** 自分の参加コードを、もう一度見る (別のパソコンやタブレットで続けるとき)。押したときだけ取りに行く */
function MyCode() {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = async () => {
    setError(null);
    try {
      setCode((await api.myCode()).code);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <details className="card league-card league-details">
      <summary>{t('参加コード')}</summary>
      <p className="league-sub">{t('別のパソコンやタブレットで続けるときに使います。ほかの人には教えないでね。')}</p>
      {code ? (
        <p className="league-key">{code}</p>
      ) : (
        <p>
          <button type="button" className="btn" onClick={() => void show()}>
            {t('参加コードを見る')}
          </button>
        </p>
      )}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
    </details>
  );
}

function Current({ entry, ranking, underReview, stopped, title }: { entry: MyEntry; ranking: RankingScope; underReview: boolean; stopped: boolean; title: string }) {
  const note = unlistedNote(entry, ranking);
  return (
    <section className="card league-card" aria-labelledby="mp-current">
      <div className="league-current__head">
        <h2 className="league-h2" id="mp-current">
          {title}
        </h2>
        <span className={`league-badge league-badge--${entry.status}`}>{statusText(entry)}</span>
      </div>
      <p className="league-current__name">{entry.name}</p>
      <p className="league-sub">
        {languageText(entry.language)} · {dateTime(entry.createdAt)}
        {entry.proxy ? ` ${t('(管理者が代わりにエントリー)')}` : ''}
      </p>
      {entry.suspendedReason ? (
        <p className="notice" role="status">
          {entry.suspendedReason}
        </p>
      ) : underReview ? (
        <ReviewNote stopped={stopped} />
      ) : entry.progress ? (
        <p className="league-sub">{progressText(entry.progress)}</p>
      ) : null}
      <dl className="league-stats">
        {entry.groupRank ? (
          <div className="league-stat">
            <dd className="league-stat__value">{tf('{n} 位', { n: entry.groupRank })}</dd>
            <dt className="league-stat__label">{t('自分のグループで')}</dt>
          </div>
        ) : null}
        {entry.rank ? (
          <div className="league-stat">
            <dd className="league-stat__value">{tf('{n} 位', { n: entry.rank })}</dd>
            <dt className="league-stat__label">{t('みんなの中で')}</dt>
          </div>
        ) : null}
        <div className="league-stat">
          <dd className="league-stat__value">{ratingText(entry.rating, entry.rd)}</dd>
          <dt className="league-stat__label">{t('レーティング')}</dt>
        </div>
        <div className="league-stat">
          <dd className="league-stat__value">{entry.games}</dd>
          <dt className="league-stat__label">{t('試合')}</dt>
        </div>
        <div className="league-stat">
          <dd className="league-stat__value">
            {entry.wins} / {entry.draws} / {entry.losses}
          </dd>
          <dt className="league-stat__label">{t('勝ち/引き分け/負け')}</dt>
        </div>
      </dl>
      {note ? <p className="league-sub">{note}</p> : null}
    </section>
  );
}

export function MyPage({ me, onChange }: { me: Me; onChange: () => void }) {
  // 入れ替えたあとの古いプログラムは、履歴に回す。いま動いている (お休み中を含む) 代表は、新しい方の 1 つ。
  // 控え (やめていないもの) は、別の欄に出す。控えを持てない人 (candidateLimit 0) には、控えが残っているときだけ出す
  const current = me.entries.find((e) => e.status !== 'retired' && !e.candidate);
  const candidateEntries = me.entries.filter((e) => e.candidate && e.status !== 'retired');
  const past = me.entries.filter((e) => e !== current && !candidateEntries.includes(e));
  const candidateLimit = me.candidateLimit ?? 0;
  const useCandidates = candidateLimit > 0 || candidateEntries.length > 0;
  // 控えにできるか (先に代表が要る・持てる数まで)。選んでいなければ、できるときは控え (代表を入れ替えるより、気軽に試せるので)
  const candidateRoom = current !== undefined && candidateEntries.length < candidateLimit;
  const [pick, setPick] = useState<'rep' | 'cand' | null>(null);
  const target = (pick ?? (candidateRoom ? 'cand' : 'rep')) === 'cand' && candidateRoom ? 'cand' : 'rep';
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairs, setPairs] = useState<PairSummary[] | null>(null);
  const [profile, setProfile] = useState<Profile>(me.profile);
  const [candidates, setCandidates] = useState<string[] | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .myPairs()
      .then((r) => setPairs(r.pairs))
      .catch(() => setPairs([]));
  }, [me]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const { fileToProgram } = await import('../convert');
      const program = await fileToProgram(file, currentLang());
      if (!me.languages.includes(program.language)) {
        throw new Error(program.language === 'python' ? t('Python のプログラムは、まだ受け付けていません') : t('このファイルは、まだ受け付けていません'));
      }
      // 名前は送らない (表示名は、発行のときに決まったニックネーム)
      await api.submit({ ...program, ...(target === 'cand' ? { candidate: true } : {}) });
      setMessage({ ok: true, text: target === 'cand' ? t('控えとしてエントリーしました。しばらくすると、組み込みの AI との対戦が始まります。') : t('エントリーしました。しばらくすると対戦が始まります。') });
      setPick(null);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      onChange();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const mine = new Set(me.entries.map((e) => e.id));
  const candidateIds = new Set(me.entries.filter((e) => e.candidate).map((e) => e.id));

  const changeProfile = async (input: { codename?: string; ranking?: RankingScope; nickname?: NicknameScope }) => {
    setProfileError(null);
    // 選んだ範囲は、すぐに画面に映す (サーバーの返事を待つと、ラジオボタンの印が一度戻って見える)。断られたら、元に戻す
    const before = profile;
    if (input.ranking || input.nickname) setProfile({ ...profile, ...(input.ranking ? { ranking: input.ranking } : {}), ...(input.nickname ? { nickname: input.nickname } : {}) });
    try {
      setProfile((await api.setProfile(input)).profile);
      setCandidates(null);
      // 順位表にのせる範囲を変えると、マイページの順位の説明も変わるので、読み直す
      if (input.ranking) onChange();
    } catch (err) {
      setProfile(before);
      setProfileError(err instanceof Error ? err.message : String(err));
    }
  };
  const loadCandidates = async () => {
    setProfileError(null);
    try {
      setCandidates((await api.codenames()).candidates);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page">
      <header className="page__head league-head">
        <h1 className="page-title">{t('マイページ')}</h1>
        <LoginBadge me={me} />
      </header>
      <div className="page__scroll league-stack">
        {/* 0. ニックネームが、まだ決まっていない人には、いちばん上で、決めてもらう (ニックネームを使える人だけ。一般参加の人などは、呼び名だけ) */}
        {me.provisional && me.nicknameAllowed ? (
          <section className="card league-card" aria-labelledby="mp-nick">
            <h2 className="league-h2" id="mp-nick">
              {t('ニックネームを決めよう')}
            </h2>
            <p className="league-sub">{t('ほかの人に見せる名前です。本名は入れないでください。')}</p>
            <p className="league-sub">{tf('先生か管理者が確かめるまで、いまの名前 ({name}) のまま参加できます。', { name: me.nickname })}</p>
            <NicknameForm me={me} onChange={onChange} />
          </section>
        ) : null}

        {/* 1. いまの状態 (開いて、まず知りたいこと) */}
        {current ? (
          <Current entry={current} ranking={profile.ranking} underReview={me.underReview} stopped={me.stopped} title={useCandidates ? t('代表のプログラム') : t('いまのプログラム')} />
        ) : (
          <section className="card league-card">
            <h2 className="league-h2">{useCandidates ? t('代表のプログラム') : t('いまのプログラム')}</h2>
            <p className="league-sub">{t('まだプログラムをエントリーしていません。')}</p>
            {me.underReview ? <ReviewNote stopped={me.stopped} /> : null}
          </section>
        )}

        {/* 1.5 控え (持てる人と、控えが残っている人だけ) */}
        {useCandidates ? <Candidates candidates={candidateEntries} representative={current} limit={candidateLimit} anchorRecords={me.anchorRecords ?? {}} onChange={onChange} /> : null}

        {/* 2. 操作: エントリーする・入れ替える (控えを持てる人は、代表と入れ替えるか、控えにするかを選ぶ) */}
        <form className="card league-card" onSubmit={submit}>
          <h2 className="league-h2">{current && candidateLimit === 0 ? t('プログラムを入れ替える') : t('プログラムをエントリーする')}</h2>
          {/* Python は、サーバーが受け付けているとき (LEAGUE_LANGUAGES) だけ案内する。入れ替わりの説明は、前のプログラムがあるときだけ */}
          <p className="league-sub">
            {me.languages.includes('python')
              ? t('「作る」で保存したファイル (.blch) か、Python のプログラム (.py) を選んで、「エントリー」を押してください。')
              : t('「作る」で保存したファイル (.blch) を選んで、「エントリー」を押してください。')}
            {current && candidateLimit === 0 ? t('前のプログラムと入れ替わります (レーティングは引き継ぎます)。') : null}
          </p>
          {current && candidateLimit > 0 ? (
            <fieldset className="league-choices">
              <legend className="league-h3">{t('エントリーのしかた')}</legend>
              <label className="league-check">
                <input type="radio" name="target" checked={target === 'cand'} disabled={!candidateRoom} onChange={() => setPick('cand')} />
                <span>{t('控えにする (代表はそのまま。組み込みの AI とだけ戦います)')}</span>
              </label>
              <label className="league-check">
                <input type="radio" name="target" checked={target === 'rep'} onChange={() => setPick('rep')} />
                <span>{t('代表と入れ替える (レーティングは引き継ぎます)')}</span>
              </label>
              {!candidateRoom ? <p className="league-sub">{t('控えがいっぱいです。どれかの控えをやめると、控えにできます。')}</p> : null}
            </fieldset>
          ) : null}
          <p className="league-sub">{t('「作る」の「リーグにエントリー」からも、エントリーできます。')}</p>
          <label className="league-field">
            <span>{t('ファイル')}</span>
            <input ref={fileInput} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {message ? (
            <p className={message.ok ? 'notice league-ok' : 'notice'} role={message.ok ? 'status' : 'alert'}>
              {message.text}
            </p>
          ) : null}
          <div className="league-actions">
            <button className="btn btn--primary btn--big" type="submit" disabled={busy || !file}>
              {busy ? t('エントリーしています…') : t('エントリー')}
            </button>
          </div>
        </form>

        {/* 3. 結果: 対戦 */}
        <section className="card league-card" aria-labelledby="mp-pairs">
          <h2 className="league-h2" id="mp-pairs">
            {t('最近の対戦')}
          </h2>
          {pairs === null ? null : pairs.length === 0 ? (
            <p className="league-sub">{t('まだ対戦していません。')}</p>
          ) : (
            <ul className="league-pairs">
              {pairs.map((p) => {
                const meIsA = mine.has(p.a.id);
                const opp = meIsA ? p.b : p.a;
                const asCandidate = candidateIds.has(meIsA ? p.a.id : p.b.id);
                const myScore = meIsA ? p.scoreA : 2 - p.scoreA;
                return (
                  <li key={p.id}>
                    <Link to={`/pairs/${p.id}`} className="league-pair">
                      <span className="league-pair__when">{dateTime(p.at)}</span>
                      <span className="league-pair__vs">
                        {tf('{name} と', { name: opp.name })}
                        {asCandidate ? ` ${t('(控え)')}` : ''}
                      </span>
                      <span className={`league-pair__score league-pair__score--${myScore > 1 ? 'win' : myScore < 1 ? 'lose' : 'draw'}`}>{myScore > 1 ? t('勝ち') : myScore < 1 ? t('負け') : t('引き分け')}</span>
                      <span className="league-sub">{p.games.map((g) => reasonText(g.reason)).join(' / ')}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 4. たまにしか見ないもの: 過去のプログラム・公開での名前 (たたんでおく) */}
        {past.length > 0 ? (
          <details className="card league-card league-details">
            <summary>
              {t('これまでのプログラム')} ({past.length})
            </summary>
            <ul className="league-history">
              {past.map((e) => (
                <li key={e.id}>
                  <strong>
                    {e.name}
                    {e.candidate ? ` ${t('(控え)')}` : ''}
                  </strong>
                  <span className="league-sub">
                    {dateTime(e.createdAt)} · {languageText(e.language)} · {statusText(e)}
                  </span>
                  <span className="league-sub">
                    {t('レーティング')} {ratingText(e.rating, e.rd)} · {e.wins} / {e.draws} / {e.losses}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {/* 名前と順位表の設定 (たまにしか使わないので、たたんでおく): ニックネームの付け直し・順位表にのせる範囲・ニックネームを見せる人・呼び名 */}
        <details className="card league-card league-details" open={me.nameRequest !== null}>
          <summary>{t('名前と順位表の設定')}</summary>
          {me.provisional || !me.nicknameAllowed ? null : (
            <>
              <h3 className="league-h3">{t('ニックネームを変える')}</h3>
              <p className="league-sub">
                {t('いまのニックネーム')}: <strong>{me.nickname}</strong>。{t('管理者が確かめると、変わります。')}
              </p>
              <NicknameForm me={me} onChange={onChange} />
            </>
          )}
          <VisibilityForm profile={profile} groupRanking={me.groupRanking} showNickname={!me.provisional} onPick={(input) => void changeProfile(input)} />
          <h3 className="league-h3">{t('呼び名')}</h3>
          <p className="league-sub">{me.provisional ? t('リーグでは、この呼び名で見えます。') : t('ニックネームを見せない人には、この呼び名が見えます。')}</p>
          <p>
            {t('いまの呼び名')}: <strong>{profile.codename}</strong>{' '}
            <button type="button" className="btn" onClick={() => void loadCandidates()}>
              {t('別の呼び名にする')}
            </button>
          </p>
          {candidates ? (
            <div className="league-candidates" role="group" aria-label={t('呼び名を選んでください')}>
              {candidates.map((c) => (
                <button key={c} type="button" className="btn" onClick={() => void changeProfile({ codename: c })}>
                  {c}
                </button>
              ))}
            </div>
          ) : null}

          {profileError ? (
            <p className="notice" role="alert">
              {profileError}
            </p>
          ) : null}
        </details>

        <MyCode />

        <div className="league-actions">
          <LogoutButton name={me.nickname} />
        </div>
      </div>
    </div>
  );
}
