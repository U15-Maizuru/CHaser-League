import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { userIdOfSerial } from '@league/invite/client';
import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useRemote } from '../hooks';
import { ACCEPT, ConvertError, fileToProgram } from '../convert';
import { buildCandidates, candidateGroups, filterCandidates, guessLanguage, parseSerial, previewOf, sourceStats, type Candidate } from './proxyLogic';

const LANGUAGE_TEXT: Record<string, string> = { python: 'Python', javascript: 'Blockly (JavaScript)' };
const languageText = (l: string): string => LANGUAGE_TEXT[l] ?? l;

/** 手順の見出し (番号つき。済んだら緑のチェック) */
function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <Card>
      <div className="step__head">
        <span className={done ? 'step__no step__no--done' : 'step__no'} aria-hidden="true">
          {done ? '✓' : n}
        </span>
        <h3>{title}</h3>
      </div>
      {children}
    </Card>
  );
}

/**
 * 代理エントリー: 本人の許可を得て預かったプログラムを、その人のエントリーとして登録する (ブラウザを使えない人など)。
 * ① だれのエントリーか (発行済みのコードと、エントリーのある参加者から、探して選ぶ) → ② プログラム (ファイルか貼り付け) → ③ 確認してエントリー。
 * ニックネーム・エントリーの検査・頻度の制限は、本人のエントリーと同じ。本人のマイページには、「(運営の人が代わりにエントリー)」と出る。
 * initialUserId: 参加者の一覧の「代理でエントリー」から来たとき、最初から選んでおく人
 */
export function ProxySubmit({ initialUserId }: { initialUserId?: string }) {
  const status = useRemote(() => bridge.status());
  const people = useRemote(() => bridge.participants());
  const issued = useRemote(() => bridge.issued());
  const { error, message, run } = useAction();

  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(initialUserId ?? '');
  const [serialText, setSerialText] = useState('');
  const [language, setLanguage] = useState('');
  const [source, setSource] = useState('');
  const [fileName, setFileName] = useState('');
  const [permitted, setPermitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  /** ブロックのファイルから変換したか。変換中か。読めなかったときの理由 */
  const [converted, setConverted] = useState(false);
  const [converting, setConverting] = useState(false);
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialUserId) setPicked(initialUserId);
  }, [initialUserId]);

  const languages = status.value?.languages ?? [];
  const candidates = useMemo(() => buildCandidates(issued.value ?? [], people.value ?? []), [issued.value, people.value]);
  const groups = useMemo(() => candidateGroups(candidates), [candidates]);
  /** グループの絞り込み ('' はすべて) */
  const [groupFilter, setGroupFilter] = useState('');
  const shown = useMemo(() => filterCandidates(candidates, query, groupFilter === '' ? null : Number(groupFilter)), [candidates, query, groupFilter]);

  // 一覧にない人を、通し番号で指定したとき (CLI で発行したコードの人など)。サーバーが、その人がいるか確かめる
  const manualSerial = parseSerial(serialText);
  const manual: Candidate | null =
    manualSerial !== null && !candidates.some((c) => c.serial === manualSerial)
      ? { userId: userIdOfSerial(manualSerial), nickname: `通し番号 ${manualSerial} の人`, serial: manualSerial, group: null, participant: null, blocked: null, note: '一覧にありません。サーバーが、その人がいるかを確かめます' }
      : null;
  const target = (manualSerial !== null && manual === null ? candidates.find((c) => c.serial === manualSerial) : undefined) ?? manual ?? candidates.find((c) => c.userId === picked) ?? null;
  const usable = target !== null && target.blocked === null;

  const lang = language || (languages.length === 1 ? languages[0]! : '');
  const stats = sourceStats(source);
  const hasSource = source.trim() !== '';
  /** ファイルから読んだか (そうなら、先頭の数行を見せる。貼り付けなら、入力欄のまま) */
  const fromFile = fileName !== '';

  const missing: string[] = [];
  if (!usable) missing.push('だれのエントリーかを選ぶ');
  if (!hasSource) missing.push('プログラムを入れる');
  else if (lang === '') missing.push('言語を選ぶ');
  if (!permitted) missing.push('本人の許可を確かめる');
  const ready = missing.length === 0 && !busy;

  /** ファイルを読む。ブロックのファイル (.blch など) は、リーグの画面と同じ変換で、JavaScript にする */
  const readFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setFileError('');
    setConverting(true);
    try {
      const program = await fileToProgram(file);
      setSource(program.source);
      setFileName(file.name);
      setConverted(program.converted);
      const guessed = program.language ?? guessLanguage(file.name, program.source, languages);
      if (guessed && languages.includes(guessed)) setLanguage(guessed);
      else if (program.language !== null) setFileError(`${languageText(program.language)}のプログラムは、いまは受け付けていません (受け付けている言語: ${languages.map(languageText).join('、')})`);
    } catch (e) {
      setFileError(e instanceof ConvertError ? e.message : `ファイルを読めませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setConverting(false);
      if (fileInput.current) fileInput.current.value = ''; // 同じファイルを、続けて選び直せるように
    }
  };

  /** 貼り付け・入力。言語がまだ決まっていないときだけ、見当をつける (選んだ言語は、書き換えない) */
  const typeSource = (text: string): void => {
    setSource(text);
    if (language === '') {
      const guessed = guessLanguage('', text, languages);
      if (guessed) setLanguage(guessed);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setOver(false);
    if (!busy && !converting) void readFile(e.dataTransfer.files[0]);
  };

  const clearSource = (): void => {
    setSource('');
    setFileName('');
    setConverted(false);
    setFileError('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const submit = () =>
    run(async () => {
      if (!target || !ready) return;
      setBusy(true);
      try {
        await unwrap(bridge.submitForParticipant(target.userId, lang, source));
        const who = `「${target.nickname}」${target.serial !== null ? ` (通し番号 ${target.serial})` : ''}`;
        clearSource();
        setPermitted(false);
        setPicked('');
        setSerialText('');
        void people.reload();
        return `${who}のエントリーとして、登録しました (${languageText(lang)}、${stats.lines} 行)。続けて、別の人の分もエントリーできます`;
      } finally {
        setBusy(false);
      }
    });

  const loadError = status.error ?? people.error ?? issued.error;

  return (
    <>
      <p className="lead">
        本人の許可を得て預かったプログラムを、その人のエントリーとして登録します (ブラウザを使えない人など)。ニックネーム・検査・エントリーの回数の制限は、本人がエントリーするときと同じです。
      </p>
      {loadError ? <Banner tone="error">{loadError}</Banner> : null}

      <Step n={1} title="だれのエントリーですか" done={usable}>
        <div className="inline">
          <input className="input input--search" placeholder="名前・グループ・通し番号で探す" value={query} onChange={(e) => setQuery(e.target.value)} disabled={busy} aria-label="名前・グループ・通し番号で探す" />
          <label>
            グループ{' '}
            <select className="input" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} disabled={busy}>
              <option value="">すべて</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.count})
                </option>
              ))}
            </select>
          </label>
          <span className="muted small">
            {shown.length} / {candidates.length} 人
          </span>
        </div>
        {candidates.length === 0 ? (
          <p className="muted">{issued.value === null ? '読み込んでいます…' : '参加コードを発行した人も、エントリーのある参加者も、まだいません。'}</p>
        ) : shown.length === 0 ? (
          <p className="muted">{query.trim() === '' ? 'このグループには、いません。' : `「${query}」に当てはまる人は、いません。`}</p>
        ) : (
          <div className="pick" role="radiogroup" aria-label="だれのエントリーか">
            {shown.map((c) => (
              <button
                key={c.userId}
                type="button"
                role="radio"
                aria-checked={target?.userId === c.userId}
                disabled={busy || c.blocked !== null}
                className={target?.userId === c.userId ? 'pick__row pick__row--on' : 'pick__row'}
                onClick={() => {
                  setPicked(c.userId);
                  setSerialText('');
                }}
              >
                <span className="pick__main">
                  {c.nickname}
                  {c.group ? <span className="muted small"> {c.group.name}</span> : null}
                  {c.serial !== null ? <span className="muted small"> 通し番号 {c.serial}</span> : null}
                </span>
                <span className="pick__meta muted small">
                  {c.blocked ?? (c.participant ? `エントリーあり · レーティング ${c.participant.rating} (${c.participant.games} 試合)` : 'まだエントリーしていません')}
                </span>
              </button>
            ))}
          </div>
        )}
        <details>
          <summary className="muted small">一覧にない人を、参加コードの通し番号で指定する</summary>
          <div className="inline details__body">
            <input className="input input--short" inputMode="numeric" placeholder="例: 12" value={serialText} onChange={(e) => setSerialText(e.target.value)} disabled={busy} aria-label="参加コードの通し番号" />
            <span className="muted small">通し番号は、「参加者」の一覧で、ニックネームにカーソルを合わせると出ます。</span>
          </div>
        </details>
        {target ? (
          <p className={target.blocked ? 'warn' : 'step__picked'}>
            選んだ人: <strong>{target.nickname}</strong>
            {target.serial !== null ? ` (通し番号 ${target.serial})` : ''}
            {target.note ? <span className="muted small"> — {target.note}</span> : null}
            {target.participant ? <span className="muted small"> — いまのエントリーは、新しいプログラムに置き換わります (レーティングは引き継ぎます)</span> : null}
          </p>
        ) : null}
      </Step>

      <Step n={2} title="プログラムを入れてください" done={hasSource && lang !== ''}>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => void readFile(e.target.files?.[0])} />
        <div
          className={over ? 'drop drop--over' : 'drop'}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          {fromFile ? (
            <>
              <strong>{fileName}</strong>
              <span className="muted small">
                {' '}
                {converted ? `ブロックを JavaScript に変換しました (${stats.lines} 行)` : `${stats.lines} 行・${stats.chars} 文字`}
              </span>
            </>
          ) : (
            <span className="muted">{converting ? 'ブロックを変換しています…' : 'ファイルをここに落とす (.blch / .py / .js)、または'}</span>
          )}{' '}
          <button type="button" className="btn" disabled={busy || converting} onClick={() => fileInput.current?.click()}>
            {fromFile ? '別のファイルにする' : 'ファイルを選ぶ'}
          </button>
          {hasSource ? (
            <>
              {' '}
              <button type="button" className="btn" disabled={busy || converting} onClick={clearSource}>
                入れ直す
              </button>
            </>
          ) : null}
        </div>
        {fileError ? <Banner tone="error">{fileError}</Banner> : null}
        {fromFile ? (
          <pre className="preview" aria-label={converted ? '変換した JavaScript の先頭' : 'プログラムの先頭'}>
            {previewOf(source)}
          </pre>
        ) : (
          <>
            <textarea className="input" rows={6} value={source} onChange={(e) => typeSource(e.target.value)} placeholder="または、ここに貼り付ける" disabled={busy} spellCheck={false} />
            {hasSource ? (
              <span className="muted small">
                {stats.lines} 行・{stats.chars} 文字
              </span>
            ) : null}
          </>
        )}
        <div className="inline">
          <span>言語:</span>
          <div className="seg" role="radiogroup" aria-label="言語">
            {languages.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={lang === l} className={lang === l ? 'seg__item seg__item--on' : 'seg__item'} disabled={busy} onClick={() => setLanguage(l)}>
                {languageText(l)}
              </button>
            ))}
          </div>
          {hasSource && lang === '' ? <span className="warn">言語を選んでください</span> : null}
        </div>
      </Step>

      <Step n={3} title="確認して、エントリーします" done={false}>
        {usable && hasSource && lang !== '' ? (
          <p className="step__summary">
            <strong>{target!.nickname}</strong> さんのエントリーとして、{languageText(lang)}のプログラム ({stats.lines} 行{converted ? '。ブロックのファイルから変換' : ''}) を登録します。本人のマイページには、「(運営の人が代わりにエントリー)」と出ます。
          </p>
        ) : (
          <ul className="checklist">
            {missing
              .filter((m) => m !== '本人の許可を確かめる')
              .map((m) => (
                <li key={m} className="todo">
                  ☐ {m}
                </li>
              ))}
          </ul>
        )}
        <label className="step__permit">
          <input type="checkbox" checked={permitted} onChange={(e) => setPermitted(e.target.checked)} disabled={busy} /> 本人の許可を得ています
        </label>
        <ActionMessages error={error} message={message} />
        <button type="button" className="btn btn--primary" disabled={!ready} onClick={() => void submit()}>
          {busy ? 'エントリーしています…' : usable ? `「${target!.nickname}」のエントリーとして登録する` : '代理でエントリーする'}
        </button>
        {!ready && !busy && missing.length > 0 ? <p className="muted small">あと: {missing.join(' → ')}</p> : null}
      </Step>
    </>
  );
}
