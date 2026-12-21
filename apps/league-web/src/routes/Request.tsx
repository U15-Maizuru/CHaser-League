import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  buildRequest,
  checkRequest,
  parseLabels,
  requestFileName,
  requestIsValid,
  requestLabels,
  serializeRequest,
  REQUEST_DAYS_MAX,
  REQUEST_GROUP_NAME_MAX,
  REQUEST_MAX_PEOPLE,
  REQUEST_NOTE_MAX,
  REQUEST_PREFIX_MAX,
  REQUEST_TEXT_MAX,
  CANDIDATES_MAX,
  type IssueRequestInput,
} from '@league/invite/request';
import {
  DEFAULT_NICKNAME_SCOPE,
  DEFAULT_RANKING_SCOPE,
  NICKNAME_SCOPES,
  RANKING_SCOPES,
  type GroupVisibility,
  type NicknameScope,
  type RankingScope,
} from '@league/invite/visibility';

/**
 * 発行の依頼 (/league/request)。主催者 (管理者でない人) が、一括発行と同じ入力をして、依頼ファイルを保存する。
 * 保存したファイルを、管理者に送ってもらい、管理者が管理アプリで読み込んで発行する ([docs/league/invite.md] の「主催者からの依頼」)。
 *
 * - 公開しない: どこからもリンクしない。検索にも出さない (noindex)。URL は、管理者が主催者に直接伝える (主催者は、ほかの人に教えない)
 * - サーバーへは何も送らない (ログインも要らない。サーバーにつながらなくても使える)
 * - 大人が読むページなので、文は t() で包まない
 */

const LOGIN_KEEP_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: '決めない (既定の長さ)' },
  { value: 'browser', label: 'ブラウザを閉じるまで (共用のパソコン)' },
  { value: '1', label: '1 日' },
  { value: '3', label: '3 日' },
  { value: '7', label: '7 日' },
  { value: '30', label: '30 日' },
];

const RANKING_TEXT: Record<RankingScope, string> = {
  none: 'のせない',
  group: 'このグループの順位表だけ',
  all: '参加者みんなの順位表まで',
  public: '公開の順位表まで',
};
const NICKNAME_TEXT: Record<NicknameScope, string> = {
  group: 'このグループの人だけ',
  all: '参加者みんな',
  public: 'だれでも (公開の順位表でも)',
};

/** 値が空なら、項目ごと消す */
function setScope<K extends keyof GroupVisibility>(v: GroupVisibility, key: K, value: string): GroupVisibility {
  const next = { ...v };
  if (value === '') delete next[key];
  else next[key] = value as GroupVisibility[K];
  return next;
}

const toInt = (s: string): number => (s.trim() === '' ? Number.NaN : Number(s));

/** ファイルとして保存する (ブラウザのダウンロード) */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 日数の入力と「期限なし」 (コードの期限・仮IDの期限) */
function DaysField({
  label,
  hint,
  days,
  noExpiry,
  onDays,
  onNoExpiry,
}: {
  label: string;
  hint?: ReactNode;
  days: string;
  noExpiry: boolean;
  onDays: (v: string) => void;
  onNoExpiry: (v: boolean) => void;
}) {
  return (
    <div className="league-actions">
      <Field label={label} hint={hint}>
        <input className="input" type="number" min={1} max={REQUEST_DAYS_MAX} value={days} disabled={noExpiry} onChange={(e) => onDays(e.target.value)} />
      </Field>
      <label className="league-check">
        <input type="checkbox" checked={noExpiry} onChange={(e) => onNoExpiry(e.target.checked)} /> 期限なし
      </label>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="league-field">
      <span>{label}</span>
      {children}
      {hint ? <span className="league-sub">{hint}</span> : null}
    </label>
  );
}

export function RequestPage() {
  // 検索に出さない。タブの名前
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    document.title = 'CHaser リーグ - 参加コードの発行の依頼';
    return () => meta.remove();
  }, []);

  const [requester, setRequester] = useState('');
  const [contact, setContact] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [groupName, setGroupName] = useState('');
  // 作り方: 仮ID (推奨。名前は、あとで本人が決める) / 名前の一覧
  const [mode, setMode] = useState<'temp' | 'names'>('temp');
  const [prefix, setPrefix] = useState('A-');
  const [count, setCount] = useState('30');
  const [start, setStart] = useState('1');
  const [text, setText] = useState('');
  const [codeDays, setCodeDays] = useState('30');
  const [codeNoExpiry, setCodeNoExpiry] = useState(false);
  const [tempDays, setTempDays] = useState('7');
  const [tempNoExpiry, setTempNoExpiry] = useState(false);
  const [loginKeep, setLoginKeep] = useState('');
  const [showRanking, setShowRanking] = useState(true);
  const [allowNickname, setAllowNickname] = useState(true);
  const [visibility, setVisibility] = useState<GroupVisibility>({});
  /** 代表の候補の数 ('' は決めない = 候補なし) */
  const [candidates, setCandidates] = useState('');
  /** 一度でも保存を押したか (押すまでは、入れていない欄の問題を出さない) */
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const input: IssueRequestInput = useMemo(
    () => ({
      requester: { name: requester, contact },
      event: { title, ...(date ? { date } : {}), ...(note.trim() ? { note } : {}) },
      group: {
        name: groupName,
        ...(loginKeep === '' ? {} : { loginKeep: loginKeep === 'browser' ? 'browser' : Number(loginKeep) }),
        ...(showRanking ? {} : { hideRanking: true as const }),
        ...(allowNickname ? {} : { noNickname: true as const }),
        ...(Object.keys(visibility).length > 0 ? { visibility } : {}),
        ...(candidates === '' ? {} : { candidates: Number(candidates) }),
      },
      people:
        mode === 'temp'
          ? { mode: 'temp', prefix: prefix.trim(), count: toInt(count), start: toInt(start), provisionalDays: tempNoExpiry ? null : toInt(tempDays) }
          : { mode: 'names', labels: parseLabels(text) },
      codeDays: codeNoExpiry ? null : toInt(codeDays),
    }),
    [requester, contact, title, date, note, groupName, loginKeep, showRanking, allowNickname, visibility, candidates, mode, prefix, count, start, tempNoExpiry, tempDays, text, codeNoExpiry, codeDays],
  );
  const check = useMemo(() => checkRequest(input), [input]);
  const labels = requestLabels(input.people);
  const valid = requestIsValid(check);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    const request = buildRequest(input);
    const name = requestFileName(request);
    download(name, serializeRequest(request));
    setSaved(name);
  };

  // 入力を変えたら、「保存しました」を消す (古いファイルを送らないように)
  useEffect(() => setSaved(null), [input]);

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">参加コードの発行の依頼</h1>
      </header>
      <form className="page__scroll league-stack" onSubmit={submit} noValidate>
        <section className="card league-card">
          <p>
            講習会で配る参加コードの発行を、管理者に依頼するための<strong>依頼ファイル</strong>を作ります。
            ここで入れたものは、<strong>どこにも送られません</strong>。最後に保存したファイルを、管理者にメールなどで送ってください。
          </p>
          <p className="league-sub">管理者が確かめて発行し、参加カード (印刷用) かコードの一覧を、下の連絡先に返します。このページの URL は、ほかの人に教えないでください (使いたい人がいたら、管理者を紹介してください)。</p>
        </section>

        <section className="card league-card league-form">
          <h2 className="league-h2">主催者 (講習会を開く人)</h2>
          <Field label="お名前">
            <input className="input" maxLength={REQUEST_TEXT_MAX} value={requester} onChange={(e) => setRequester(e.target.value)} autoComplete="name" />
          </Field>
          <Field label="連絡先 (メールアドレスなど)" hint="発行したコードを返す先です">
            <input className="input" maxLength={REQUEST_TEXT_MAX} value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="email" />
          </Field>
        </section>

        <section className="card league-card league-form">
          <h2 className="league-h2">講習会</h2>
          <Field label="講習会の名前">
            <input className="input" maxLength={REQUEST_TEXT_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例: 〇〇小 プログラミング講習会" />
          </Field>
          <Field label="実施日">
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="管理者へのメモ (任意)">
            <textarea className="input textarea" rows={3} maxLength={REQUEST_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </section>

        <section className="card league-card league-form">
          <h2 className="league-h2">参加する人</h2>
          <Field label={`グループの名前 (${REQUEST_GROUP_NAME_MAX} 文字まで)`} hint="講習会の参加者をまとめる名前です。グループの中の順位表を見られます">
            <input className="input" maxLength={REQUEST_GROUP_NAME_MAX} value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="例: 〇〇小 12/20" />
          </Field>
          <div className="league-choices" role="radiogroup" aria-label="作り方">
            <label className="league-check">
              <input type="radio" name="mode" checked={mode === 'temp'} onChange={() => setMode('temp')} />
              <span>
                <strong>仮IDで作る (推奨)</strong> — A-01, A-02 … のような仮の名前でコードを作ります。ニックネームは、参加者があとで自分で決めます
              </span>
            </label>
            <label className="league-check">
              <input type="radio" name="mode" checked={mode === 'names'} onChange={() => setMode('names')} />
              <span>
                <strong>ニックネームの一覧で作る</strong> — 先にニックネームを決めておくとき
              </span>
            </label>
          </div>
          {mode === 'temp' ? (
            <>
              <div className="league-actions">
                <Field label="頭文字">
                  <input className="input" maxLength={REQUEST_PREFIX_MAX} value={prefix} onChange={(e) => setPrefix(e.target.value)} />
                </Field>
                <Field label="人数">
                  <input className="input" type="number" min={1} max={REQUEST_MAX_PEOPLE} value={count} onChange={(e) => setCount(e.target.value)} />
                </Field>
                <Field label="最初の番号">
                  <input className="input" type="number" min={0} value={start} onChange={(e) => setStart(e.target.value)} />
                </Field>
              </div>
              <p className="league-sub">{labels.length > 0 && labels.length <= REQUEST_MAX_PEOPLE ? `${labels[0]} 〜 ${labels[labels.length - 1]} (${labels.length} 人)` : '人数と番号を入れてください'}</p>
            </>
          ) : (
            <Field label="ニックネーム (1 行に 1 人)" hint={`${labels.length} 人。本名・学校名は入れないでください (ほかの参加者にも見える名前です)`}>
              <textarea className="input textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'はやぶさ\nつばめ\nひばり'} spellCheck={false} />
            </Field>
          )}
          {check.lineErrors.length > 0 && (tried || mode === 'names') ? (
            <ul className="notice notice--error league-problems" role="alert">
              {check.lineErrors.slice(0, 20).map((l) => (
                <li key={`${l.index}-${l.label}`}>
                  ✖ {l.index} 行目「{l.label}」: {l.message}
                </li>
              ))}
              {check.lineErrors.length > 20 ? <li>ほか {check.lineErrors.length - 20} 件</li> : null}
            </ul>
          ) : null}
          {check.warnings.length > 0 ? (
            <ul className="notice league-problems">
              {check.warnings.map((w) => (
                <li key={`${w.index}-${w.label}`}>
                  ⚠ {w.index} 行目「{w.label}」: {w.message}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <details className="card league-card league-details">
          <summary>期限とグループの設定 (通常は、変更不要です)</summary>
          <div className="league-form">
            <DaysField label="コードの期限 (発行から何日)" days={codeDays} noExpiry={codeNoExpiry} onDays={setCodeDays} onNoExpiry={setCodeNoExpiry} />
            {mode === 'temp' ? (
              <DaysField
                label="仮IDの期限 (発行から何日)"
                hint="参加者は、この日までにニックネームを決めます。過ぎると、決めていない人はログインできなくなります (管理者が延ばせます)"
                days={tempDays}
                noExpiry={tempNoExpiry}
                onDays={setTempDays}
                onNoExpiry={setTempNoExpiry}
              />
            ) : null}
            <Field label="ログインを残す長さ" hint="共用のパソコンを使う講習会では「ブラウザを閉じるまで」にしてください">
              <select className="input" value={loginKeep} onChange={(e) => setLoginKeep(e.target.value)}>
                {LOGIN_KEEP_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <label className="league-check">
              <input type="checkbox" checked={showRanking} onChange={(e) => setShowRanking(e.target.checked)} /> 参加者に、グループの中の順位を見せる (順位で比べない授業などでは外す)
            </label>
            <label className="league-check">
              <input type="checkbox" checked={allowNickname} onChange={(e) => setAllowNickname(e.target.checked)} /> 参加者が、ニックネームを申し込める (外すと、自動でつく呼び名だけ)
            </label>
            <Field label="代表の候補の数" hint="候補は、順位表にのせずに、組み込みの AI とだけ対戦して試せるプログラムです (代表とは別に持てる数)">
              <select className="input" value={candidates} onChange={(e) => setCandidates(e.target.value)}>
                <option value="">使わない (候補なし)</option>
                {Array.from({ length: CANDIDATES_MAX }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={String(n)}>
                    {n} つまで
                  </option>
                ))}
              </select>
            </Field>
            <Field label="順位表にのせる範囲 (はじめは)" hint="参加者は、マイページで変えられます">
              <select className="input" value={visibility.rankingDefault ?? ''} onChange={(e) => setVisibility(setScope(visibility, 'rankingDefault', e.target.value))}>
                {RANKING_SCOPES.map((s) => (
                  <option key={s} value={s === DEFAULT_RANKING_SCOPE ? '' : s}>
                    {RANKING_TEXT[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="順位表にのせる範囲 (参加者が選べるのは)">
              <select className="input" value={visibility.rankingMax ?? ''} onChange={(e) => setVisibility(setScope(visibility, 'rankingMax', e.target.value))}>
                <option value="">どれでも</option>
                {RANKING_SCOPES.filter((s) => s !== 'public').map((s) => (
                  <option key={s} value={s}>
                    {s === 'none' ? '「のせない」だけ' : RANKING_TEXT[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="ニックネームを見せる人 (はじめは)" hint="見せない人には、自動でつく呼び名が見えます">
              <select className="input" value={visibility.nicknameDefault ?? ''} onChange={(e) => setVisibility(setScope(visibility, 'nicknameDefault', e.target.value))}>
                {NICKNAME_SCOPES.map((s) => (
                  <option key={s} value={s === DEFAULT_NICKNAME_SCOPE ? '' : s}>
                    {NICKNAME_TEXT[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="ニックネームを見せる人 (参加者が選べるのは)">
              <select className="input" value={visibility.nicknameMax ?? ''} onChange={(e) => setVisibility(setScope(visibility, 'nicknameMax', e.target.value))}>
                <option value="">どれでも</option>
                {NICKNAME_SCOPES.filter((s) => s !== 'public').map((s) => (
                  <option key={s} value={s}>
                    {NICKNAME_TEXT[s]}まで
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </details>

        <section className="card league-card league-form">
          {tried && check.errors.length > 0 ? (
            <ul className="notice notice--error league-problems" role="alert">
              {check.errors.map((m) => (
                <li key={m}>✖ {m}</li>
              ))}
            </ul>
          ) : null}
          {tried && check.lineErrors.length > 0 ? (
            <p className="notice notice--error" role="alert">
              ✖ 直す必要のある行があります ({check.lineErrors.length} 件。「参加する人」を見てください)
            </p>
          ) : null}
          <div className="league-actions">
            <button type="submit" className="btn btn--primary">
              依頼ファイルを保存する
            </button>
          </div>
          {saved ? (
            <p className="league-ok" role="status">
              「{saved}」を保存しました。このファイルを、管理者に送ってください。
            </p>
          ) : null}
        </section>
      </form>
    </div>
  );
}
