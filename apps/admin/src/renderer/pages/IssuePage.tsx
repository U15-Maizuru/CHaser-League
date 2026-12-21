import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { normalizeForMatch } from '@league/invite/client';
import { checkRequest, parseRequest, REQUEST_FILE_MAX_BYTES, type IssueRequest } from '@league/invite/request';
import type { BatchIssueOptions, GroupView, IssueResult } from '../../shared/ipc';
import { bridge, errorText, unwrap } from '../bridge';
import { InviteCards } from '../components/InviteCards';
import { CODE_SECRET_NOTE, candidatesText, expiryText, loginKeepText } from '../format';
import { visibilitySummary } from './GroupVisibilityFields';
import { useConfirm } from '../components/ConfirmProvider';
import { parseLabels, tempLabels } from './issueLogic';
import { OrganizerFromRequest } from './OrganizerFromRequest';

export function IssuePage({ serverUrl, presetGroup = null }: { serverUrl: string; presetGroup?: number | null }) {
  const confirm = useConfirm();
  const [text, setText] = useState('');
  // 作り方: 名前を貼る / 仮IDで作る (講習会で、先にコードを作って配る。名前は、あとで決まる)
  const [mode, setMode] = useState<'names' | 'temp'>('names');
  const [prefix, setPrefix] = useState('');
  const [count, setCount] = useState('30');
  const [start, setStart] = useState('1');
  // 仮IDの期限 (コードの期限とは別。仮IDのあいだだけ)
  const [tempDays, setTempDays] = useState('7');
  const [tempNoExpiry, setTempNoExpiry] = useState(false);
  const [days, setDays] = useState('30');
  const [noExpiry, setNoExpiry] = useState(false);
  // グループ: 既存の ID (文字列)・'__new' (新しい名前で作る)・'' (まだ選んでいない)。発行には、グループが要る
  const [groups, setGroups] = useState<GroupView[] | null>(null);
  const [groupChoice, setGroupChoice] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  /** 発行したグループの名前 (結果の画面に出す) */
  const [usedGroup, setUsedGroup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IssueResult | null>(null);
  const [showCards, setShowCards] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** 読み込んだ依頼ファイル (主催者が作ったもの)。dropped: 正しくなくて読み飛ばしたグループの設定 */
  const [request, setRequest] = useState<{ request: IssueRequest; fileName: string; dropped: string[]; existingGroup: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const labels = mode === 'temp' ? tempLabels(prefix.trim(), Number(count), Number(start)) : parseLabels(text);
  const isTemp = mode === 'temp';

  const loadGroups = async () => {
    try {
      setGroups(await unwrap(bridge.groups()));
    } catch (e) {
      setGroups([]); // 読めないときは、新しい名前で作るだけにする
      setError(errorText(e));
    }
  };
  useEffect(() => void loadGroups(), []);

  /** サーバーの既定のコードの期限 (日数。一般参加のグループの値) */
  const serverDays = groups?.find((g) => g.fixed)?.validityDays ?? 30;
  const selectable = (groups ?? []).filter((g) => !g.fixed);

  /** グループを選ぶと、コードの期限・期限なしが、そのグループの既定になる (この発行だけ、あとから変えてもよい) */
  const choose = (value: string, list: GroupView[] | null = groups) => {
    setGroupChoice(value);
    const g = list?.find((x) => String(x.id) === value);
    setNoExpiry(g ? g.validityDays === null : false);
    setDays(String(g?.validityDays ?? serverDays));
  };

  // 最初の選択: 「コードを発行…」を押したグループ。なければ、最後に作ったグループ (それもなければ、新しい名前)
  useEffect(() => {
    if (groups === null || groupChoice !== '') return;
    const preset = presetGroup === null ? undefined : groups.find((g) => g.id === presetGroup && !g.fixed);
    const latest = [...groups].filter((g) => !g.fixed).sort((a, b) => b.createdAt - a.createdAt)[0];
    choose(preset ? String(preset.id) : latest ? String(latest.id) : '__new', groups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const typedKey = normalizeForMatch(newGroupName);
  const nameClash = groupChoice === '__new' && typedKey !== '' && (groups ?? []).some((g) => normalizeForMatch(g.name) === typedKey);
  const groupReady = groupChoice !== '' && (groupChoice !== '__new' || (newGroupName.trim() !== '' && !nameClash));
  const selectedGroup = selectable.find((g) => String(g.id) === groupChoice);

  /** 依頼ファイルを読み込んで、入力欄に入れる (発行は、確かめてから、いつもどおり押す) */
  const loadRequest = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 同じファイルを、もう一度選べるように
    if (!file) return;
    setError(null);
    setMessage(null);
    if (file.size > REQUEST_FILE_MAX_BYTES) {
      setError('依頼ファイルが大きすぎます (1 MB まで)');
      return;
    }
    const parsed = parseRequest(await file.text());
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    const r = parsed.request;
    if (r.people.mode === 'temp') {
      setMode('temp');
      setPrefix(r.people.prefix);
      setCount(String(r.people.count));
      setStart(String(r.people.start));
      setTempNoExpiry(r.people.provisionalDays === null);
      if (r.people.provisionalDays !== null) setTempDays(String(r.people.provisionalDays));
    } else {
      setMode('names');
      setText(r.people.labels.join('\n'));
    }
    // 同じ名前のグループがあれば、それを選ぶ (設定は変えない)。なければ、新しいグループ (依頼の設定で作る)
    const key = normalizeForMatch(r.group.name);
    const same = selectable.find((g) => normalizeForMatch(g.name) === key);
    if (same) choose(String(same.id));
    else {
      setGroupChoice('__new');
      setNewGroupName(r.group.name.trim());
    }
    // コードの期限は、依頼の値 (グループを選んだときの既定より、あとに入れる)
    setNoExpiry(r.codeDays === null);
    if (r.codeDays !== null) setDays(String(r.codeDays));
    setRequest({ request: r, fileName: file.name, dropped: parsed.dropped, existingGroup: same?.name ?? null });
  };

  /** 依頼のグループの設定で、新しいグループを作る (作ったグループの ID を返す) */
  const createRequestedGroup = async (r: IssueRequest, name: string, validityDays: number | null): Promise<number> => {
    const list = await unwrap(bridge.createGroup(name, validityDays, r.group.loginKeep));
    const key = normalizeForMatch(name);
    const created = list.find((g) => !g.fixed && normalizeForMatch(g.name) === key);
    if (!created) throw new Error('作ったグループが見つかりません');
    if (r.group.hideRanking || r.group.noNickname || r.group.visibility || r.group.candidates !== undefined) {
      await unwrap(
        bridge.updateGroup(created.id, {
          showRanking: !r.group.hideRanking,
          allowNickname: !r.group.noNickname,
          ...(r.group.visibility ? { visibility: r.group.visibility } : {}),
          ...(r.group.candidates !== undefined ? { candidates: r.group.candidates } : {}),
        }),
      );
    }
    return created.id;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (labels.length === 0 || !groupReady) return;
    const groupLabel = groupChoice === '__new' ? `新しいグループ「${newGroupName.trim()}」${request ? ' (依頼の設定で作る)' : ''}` : `グループ「${selectedGroup?.name ?? ''}」`;
    if (!(await confirm({ title: `${labels.length} 人ぶんの参加コードを発行しますか？`, message: isTemp ? `${groupLabel}に、仮ID (${labels[0]} 〜 ${labels[labels.length - 1]}) で発行します。仮IDは、名前が決まるまで、どの画面にも出ず、呼び名で出ます。仮IDの期限は、${tempNoExpiry ? 'なし' : `${tempDays} 日後まで`}です。` : `${groupLabel}に発行します。ニックネームは、その場でサーバーに登録されます。`, confirmLabel: '発行する' }))) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const options: BatchIssueOptions = noExpiry ? { noExpiry: true } : { days: Number(days) };
      if (isTemp) {
        options.provisional = true;
        options.provisionalDays = tempNoExpiry ? null : Number(tempDays);
      }
      if (groupChoice === '__new' && request) {
        // 依頼ファイルから: グループを、依頼の設定 (ログインを残す長さ・順位・ニックネーム・見せる範囲) で先に作る
        const id = await createRequestedGroup(request.request, newGroupName.trim(), noExpiry ? null : Number(days));
        // 発行が検査で止まっても、作ったグループは残る。次に押したとき、同じグループに発行する
        setGroupChoice(String(id));
        await loadGroups();
        options.group = id;
      } else if (groupChoice === '__new') options.groupName = newGroupName.trim();
      else options.group = Number(groupChoice);
      setResult(await unwrap(bridge.issue(labels, options)));
      setUsedGroup(groupChoice === '__new' ? newGroupName.trim() : (selectedGroup?.name ?? null));
      setShowCards(false);
      void loadGroups(); // 新しいグループが、次の発行の選択肢に出る
      setGroupChoice('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const saveCsv = async () => {
    if (!result) return;
    try {
      const saved = await unwrap(bridge.saveCsv(result.entries));
      setMessage(saved ? `保存しました: ${saved.path}` : null);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const copyAll = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.entries.map((e) => `${e.nickname}\t${e.code}\t${expiryText(e.expiresAt)}`).join('\n'));
      setMessage('コピーしました (タブ区切り。表計算に貼り付けられます)');
    } catch {
      setMessage('コピーできませんでした。CSV で保存してください');
    }
  };

  const reset = () => {
    setResult(null);
    setRequest(null);
    setText('');
    setShowCards(false);
    setMessage(null);
  };

  return (
    <section>
      {result === null ? (
        <p className="lead no-print">参加コードをまとめて発行します (講習会で配る、など)。本名・学校名は入れないでください。</p>
      ) : null}
      {result === null ? (
        <div className="inline no-print">
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            依頼ファイルを読み込む…
          </button>
          <span className="muted small">主催者が作った依頼ファイル (.chaser-request.json) の中身を、下の入力欄に入れます</span>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => void loadRequest(e)} aria-label="依頼ファイル" />
        </div>
      ) : null}
      {request ? <RequestSummary request={request.request} fileName={request.fileName} dropped={request.dropped} existingGroup={request.existingGroup} done={result !== null} onClear={result === null ? () => setRequest(null) : undefined} /> : null}
      {request && result ? <OrganizerFromRequest name={request.request.requester.name} group={(groups ?? []).find((g) => g.name === usedGroup) ?? null} serverUrl={serverUrl} /> : null}
      {result === null ? (
        <form className="card no-print" onSubmit={submit}>
          <div className="row">
            <label className="field">
              <span>グループ (講習会・大会などの単位)</span>
              <select className="input" value={groupChoice} onChange={(e) => choose(e.target.value)} aria-label="グループ">
                {groups === null ? <option value="">読み込んでいます…</option> : null}
                {selectable.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name} ({g.active} 人)
                  </option>
                ))}
                <option value="__new">新しいグループを作る…</option>
              </select>
            </label>
            {groupChoice === '__new' ? (
              <label className="field">
                <span>新しいグループの名前 (20 文字まで)</span>
                <input className="input" maxLength={20} value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} placeholder="例: 舞鶴 11 月の講習会" />
              </label>
            ) : null}
          </div>
          {nameClash ? <p className="notice notice--warn">同じ名前のグループが、もうあります。上の一覧から選んでください。</p> : null}
          <div className="seg" role="radiogroup" aria-label="作り方">
            <button type="button" role="radio" aria-checked={!isTemp} className={!isTemp ? 'seg__item seg__item--on' : 'seg__item'} onClick={() => setMode('names')}>
              名前を貼る
            </button>
            <button type="button" role="radio" aria-checked={isTemp} className={isTemp ? 'seg__item seg__item--on' : 'seg__item'} onClick={() => setMode('temp')}>
              仮IDで作る (講習会)
            </button>
          </div>
          {isTemp ? (
            <>
              <div className="row">
                <label className="field">
                  <span>頭文字</span>
                  <input className="input" maxLength={8} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="例: A-" />
                </label>
                <label className="field field--short">
                  <span>人数</span>
                  <input className="input" type="number" min={1} max={500} value={count} onChange={(e) => setCount(e.target.value)} />
                </label>
                <label className="field field--short">
                  <span>最初の番号</span>
                  <input className="input" type="number" min={0} value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
              </div>
              <p className="muted small">
                {labels.length > 0 ? `${labels[0]} 〜 ${labels[labels.length - 1]} (${labels.length} 人)` : '人数と番号を入れてください'}。カードに「仮ID」と印刷されます。名前は、本人が決めます (承認は「確認待ち」の〈名前の申請〉で)。
              </p>
            </>
          ) : (
            <label className="field">
              <span>ニックネーム (1行1人)</span>
              <textarea className="input textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'はやぶさ\nつばめ\nひばり'} spellCheck={false} />
              <span className="muted small">{labels.length} 人</span>
            </label>
          )}
          {/* 期限は、ふだん変えないので、1 行の要約にして、変えるときだけ開く */}
          <details className="fold">
            <summary>
              期限: コード {noExpiry ? '期限なし' : `${days} 日`}
              {isTemp ? ` ・ 仮ID ${tempNoExpiry ? '期限なし' : `${tempDays} 日`}` : ''} (変えるときは開く)
            </summary>
            <div className="row">
              <label className="field field--short">
                <span>コードの期限 (日後まで)</span>
                <input className="input" type="number" min={1} max={3000} value={days} disabled={noExpiry} onChange={(e) => setDays(e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={noExpiry} onChange={(e) => setNoExpiry(e.target.checked)} /> 期限なし
              </label>
              {isTemp ? (
                <>
                  <label className="field field--short">
                    <span>仮IDの期限 (日後まで)</span>
                    <input className="input" type="number" min={1} max={3000} value={tempDays} disabled={tempNoExpiry} onChange={(e) => setTempDays(e.target.value)} />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={tempNoExpiry} onChange={(e) => setTempNoExpiry(e.target.checked)} /> 期限なし
                  </label>
                </>
              ) : null}
            </div>
            <p className="muted small">
              {groupChoice === '__new'
                ? '新しいグループの既定のコードの期限は、ここで決めた日数 (期限なし) になります。'
                : selectedGroup
                  ? `コードの期限の既定は、このグループの値です (${selectedGroup.validityDays === null ? '期限なし' : `${selectedGroup.validityDays} 日`})。変えると、この発行だけに効きます。`
                  : ''}
              {isTemp ? ' 仮IDの期限は、名前が決まるまでの期限です。過ぎると、名前が決まっていない人は、ログインできなくなります (記録は残ります。「参加者」で期限を延ばすと、また使えます)。' : ''}
            </p>
          </details>
          {error ? (
            <p className="notice notice--error pre" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            <button type="submit" className="btn btn--primary" disabled={busy || labels.length === 0 || !groupReady}>
              {busy ? '発行しています…' : `${labels.length} 人ぶん発行する`}
            </button>
          </div>
          <p className="muted small">1つでも検査に通らないニックネームがあると、1つも発行しません。理由は行ごとに表示されます (一度に 500 人まで)。</p>
        </form>
      ) : (
        <>
          <div className="card no-print">
            <p>
              <strong>{result.entries.length} 件</strong> {usedGroup ? `グループ「${usedGroup}」に` : ''}発行しました。{CODE_SECRET_NOTE}
              この画面を離れると、コードの一覧は消えます (あとから「参加者」の一覧で、1件ずつ見られます)。
            </p>
            {result.warnings.map((w) => (
              <p key={`${w.index}-${w.nickname}`} className="warn">
                ⚠ {w.index} 人目「{w.nickname}」: {w.message}
              </p>
            ))}
            <div className="inline">
              <button type="button" className="btn btn--primary" onClick={() => void saveCsv()}>
                CSV で保存
              </button>
              <button type="button" className="btn" onClick={() => setShowCards((v) => !v)}>
                {showCards ? 'カードを隠す' : '印刷用カードを表示'}
              </button>
              {showCards ? (
                <button type="button" className="btn" onClick={() => window.print()}>
                  印刷
                </button>
              ) : null}
              <button type="button" className="btn" onClick={() => void copyAll()}>
                コピー
              </button>
              <button type="button" className="btn" onClick={reset}>
                新しく発行する
              </button>
            </div>
            {message ? <p className="notice" role="status">{message}</p> : null}
            {error ? (
              <p className="notice notice--error" role="alert">
                {error}
              </p>
            ) : null}
          </div>

          {showCards ? (
            <InviteCards cards={result.entries} serverUrl={serverUrl} />
          ) : (
            <div className="table-wrap no-print">
              <table className="table">
                <thead>
                  <tr>
                    <th>{isTemp ? '仮ID' : 'ニックネーム'}</th>
                    <th>参加コード</th>
                    <th>{isTemp ? '期限' : '有効期限'}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.entries.map((e) => (
                    <tr key={e.serial}>
                      <td>{e.nickname}</td>
                      <td className="code">{e.code}</td>
                      <td>{expiryText(e.expiresAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** 読み込んだ依頼の中身 (だれから・どの講習会・グループの設定・形式の検査)。発行のあとは、返す先を出す */
function RequestSummary({ request, fileName, dropped, existingGroup, done, onClear }: { request: IssueRequest; fileName: string; dropped: string[]; existingGroup: string | null; done: boolean; onClear?: () => void }) {
  const check = checkRequest(request);
  const g = request.group;
  const settings = [
    `ログインを残す長さ: ${loginKeepText(g.loginKeep)}`,
    g.hideRanking ? 'グループの中の順位を見せない' : '',
    g.noNickname ? 'ニックネームを申し込めない' : '',
    g.candidates !== undefined && g.candidates > 0 ? `代表の${candidatesText(g.candidates)}` : '',
  ].filter(Boolean);
  return (
    <div className="card no-print">
      <p>
        <strong>依頼</strong> ({fileName}): {request.requester.name} さん ({request.requester.contact})
        {request.event.title ? ` ・ ${request.event.title}` : ''}
        {request.event.date ? ` ・ ${request.event.date}` : ''}
      </p>
      {done ? <p className="notice">発行したコード (CSV か印刷したカード) を、{request.requester.contact} に返してください。</p> : null}
      {request.event.note ? <p className="pre">メモ: {request.event.note}</p> : null}
      {done ? null : (
        <>
          <p className="muted small">
            グループの設定 (新しいグループを作るときだけ使う。同じ名前のグループがあれば、そのグループに入れて、設定は変えない): {settings.join(' ・ ')}
            {visibilitySummary(g.visibility)}
          </p>
          {existingGroup !== null ? (
            <p className="warn">⚠ 同じ名前のグループ「{existingGroup}」が、もうあるので、それを選びました。同じ依頼を 2 回読み込んでいないか、確かめてください (別の講習会なら、「新しいグループを作る」で名前を変えてください)。</p>
          ) : null}
          {dropped.length > 0 ? <p className="warn">⚠ 依頼の設定のうち、{dropped.join('・')} は正しくなかったので、読み飛ばしました (「グループ」で決めてください)。</p> : null}
          {check.errors.length > 0 || check.lineErrors.length > 0 ? (
            <p className="warn">
              ⚠ 依頼の中身に、直すところがあります: {[...check.errors, ...check.lineErrors.slice(0, 5).map((l) => `${l.index} 人目「${l.label}」: ${l.message}`)].join(' / ')}
            </p>
          ) : null}
          {check.warnings.map((w) => (
            <p key={`${w.index}-${w.label}`} className="warn">
              ⚠ {w.index} 人目「{w.label}」: {w.message}
            </p>
          ))}
          {onClear ? (
            <button type="button" className="btn" onClick={onClear}>
              依頼を外す (入力欄はそのまま)
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
