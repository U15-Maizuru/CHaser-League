import { useEffect, useState, type FormEvent } from 'react';
import { normalizeForMatch } from '@league/invite/client';
import type { BatchIssueOptions, GroupView, IssueResult } from '../../shared/ipc';
import { bridge, errorText, unwrap } from '../bridge';
import { InviteCards } from '../components/InviteCards';
import { expiryText } from '../format';
import { useConfirm } from '../components/ConfirmProvider';

/** 1行1人のニックネームを、空行を除いて並べる */
export function parseLabels(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function IssuePage({ serverUrl }: { serverUrl: string }) {
  const confirm = useConfirm();
  const [text, setText] = useState('');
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

  const labels = parseLabels(text);

  const loadGroups = async () => {
    try {
      setGroups(await unwrap(bridge.groups()));
    } catch (e) {
      setGroups([]); // 読めないときは、新しい名前で作るだけにする
      setError(errorText(e));
    }
  };
  useEffect(() => void loadGroups(), []);

  /** サーバーの既定の有効日数 (公開申請のグループの値) */
  const serverDays = groups?.find((g) => g.fixed)?.validityDays ?? 30;
  const selectable = (groups ?? []).filter((g) => !g.fixed);

  /** グループを選ぶと、有効日数・期限なしが、そのグループの既定になる (この発行だけ、あとから変えてもよい) */
  const choose = (value: string, list: GroupView[] | null = groups) => {
    setGroupChoice(value);
    const g = list?.find((x) => String(x.id) === value);
    setNoExpiry(g ? g.validityDays === null : false);
    setDays(String(g?.validityDays ?? serverDays));
  };

  // 最初の選択: 最後に作ったグループ (なければ、新しい名前)
  useEffect(() => {
    if (groups === null || groupChoice !== '') return;
    const latest = [...groups].filter((g) => !g.fixed).sort((a, b) => b.createdAt - a.createdAt)[0];
    choose(latest ? String(latest.id) : '__new', groups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const typedKey = normalizeForMatch(newGroupName);
  const nameClash = groupChoice === '__new' && typedKey !== '' && (groups ?? []).some((g) => normalizeForMatch(g.name) === typedKey);
  const groupReady = groupChoice !== '' && (groupChoice !== '__new' || (newGroupName.trim() !== '' && !nameClash));
  const selectedGroup = selectable.find((g) => String(g.id) === groupChoice);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (labels.length === 0 || !groupReady) return;
    const groupLabel = groupChoice === '__new' ? `新しいグループ「${newGroupName.trim()}」` : `グループ「${selectedGroup?.name ?? ''}」`;
    if (!(await confirm({ title: `${labels.length} 人ぶんの招待コードを発行しますか？`, message: `${groupLabel}に発行します。ニックネームは、その場でサーバーに登録されます。`, confirmLabel: '発行する' }))) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const options: BatchIssueOptions = noExpiry ? { noExpiry: true } : { days: Number(days) };
      if (groupChoice === '__new') options.groupName = newGroupName.trim();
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
    setText('');
    setShowCards(false);
    setMessage(null);
  };

  return (
    <section>
      {result === null ? (
        <p className="lead no-print">
          申請なしで、招待コードをまとめて発行します (講習会で配る、など)。ニックネームはその場で登録され、参加者は名前を付けません。本名・学校名は入れないでください。
        </p>
      ) : null}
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
          <label className="field">
            <span>ニックネーム (1行1人)</span>
            <textarea className="input textarea" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'はやぶさ\nつばめ\nひばり'} spellCheck={false} />
            <span className="muted small">{labels.length} 人</span>
          </label>
          <div className="row">
            <label className="field field--short">
              <span>有効日数</span>
              <input className="input" type="number" min={1} max={3000} value={days} disabled={noExpiry} onChange={(e) => setDays(e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={noExpiry} onChange={(e) => setNoExpiry(e.target.checked)} /> 期限なし
            </label>
          </div>
          <p className="muted small">
            {groupChoice === '__new'
              ? '新しいグループの既定の有効日数は、ここで決めた日数 (期限なし) になります。'
              : selectedGroup
                ? `有効日数の既定は、このグループの値です (${selectedGroup.validityDays === null ? '期限なし' : `${selectedGroup.validityDays} 日`})。変えると、この発行だけに効きます。`
                : ''}
          </p>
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
              <strong>{result.entries.length} 件</strong> {usedGroup ? `グループ「${usedGroup}」に` : ''}発行しました。コードは本人にだけ渡してください (知っている人は、そのユーザーとして参加できます)。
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
                    <th>ニックネーム</th>
                    <th>招待コード</th>
                    <th>有効期限</th>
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
