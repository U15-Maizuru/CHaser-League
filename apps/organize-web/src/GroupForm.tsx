// 講座 (グループ) の名前と設定のフォーム。新しく作るときと、変えるときに使う。範囲は、依頼のページと同じ。

import { useState, type ReactNode } from 'react';
import { CANDIDATES_MAX, LOGIN_KEEP_DAYS_MAX, NICKNAME_SCOPES, NICKNAME_SCOPE_TEXT, RANKING_SCOPES, RANKING_SCOPE_TEXT } from '@league/invite/client';
import type { GroupInput, OrganizerGroupView, OrganizerPersonView } from './api';
import { parseDays, settingsImpact } from './logic';

export function GroupForm(props: {
  initial?: OrganizerGroupView;
  /** いまの講座の人 (設定を変えると何が起きるかを出すため) */
  people?: readonly OrganizerPersonView[];
  busy: boolean;
  submitLabel: string;
  onSubmit: (input: GroupInput) => void;
  onCancel?: () => void;
}): ReactNode {
  const g = props.initial;
  const [name, setName] = useState(g?.name ?? '');
  const [days, setDays] = useState(g ? (g.validityDays === null ? '' : String(g.validityDays)) : '30');
  const [keep, setKeep] = useState<string>(g?.loginKeep === null || g?.loginKeep === undefined ? '' : String(g.loginKeep));
  const [showRanking, setShowRanking] = useState(g?.showRanking ?? true);
  const [allowNickname, setAllowNickname] = useState(g?.allowNickname ?? true);
  const [candidates, setCandidates] = useState(g?.candidates === null || g?.candidates === undefined ? '' : String(g.candidates));
  const [rankingMax, setRankingMax] = useState(g?.visibility.rankingMax ?? '');
  const [rankingDefault, setRankingDefault] = useState(g?.visibility.rankingDefault ?? '');
  const [nicknameMax, setNicknameMax] = useState(g?.visibility.nicknameMax ?? '');
  const [nicknameDefault, setNicknameDefault] = useState(g?.visibility.nicknameDefault ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const locked = g?.expiryLocked === true;
  const impact =
    g && props.people
      ? settingsImpact(
          props.people,
          { showRanking: g.showRanking, visibility: g.visibility },
          { showRanking, visibility: { ...(rankingMax ? { rankingMax: rankingMax as never } : {}), ...(nicknameMax ? { nicknameMax: nicknameMax as never } : {}) } },
        )
      : [];

  const submit = (): void => {
    const d = parseDays(days);
    if (d === 'bad') return setProblem('期限は日数 (数字) で入れてください。空にすると期限なしです');
    const visibility = Object.fromEntries(
      Object.entries({ rankingDefault, rankingMax, nicknameDefault, nicknameMax }).filter(([, v]) => v !== ''),
    ) as GroupInput['visibility'];
    setProblem(null);
    props.onSubmit({
      name,
      validityDays: d,
      loginKeep: keep === '' ? null : keep === 'browser' ? 'browser' : Number(keep),
      showRanking,
      allowNickname,
      candidates: candidates === '' ? null : Number(candidates),
      visibility,
    });
  };

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="field">
        講座の名前 (20 文字まで。ほかの講座と同じ名前は使えません)
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} required />
      </label>
      <label className="field">
        参加コードの期限 (発行した日から何日。空で期限なし)
        <input className="short" value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" disabled={locked} />
        {locked ? <span className="muted small">管理者が決めています</span> : null}
      </label>
      <label className="field">
        ログインを残す長さ
        <select value={keep} onChange={(e) => setKeep(e.target.value)}>
          <option value="">決めない (サーバーの既定)</option>
          <option value="browser">ブラウザを閉じるまで (共用のパソコン向け)</option>
          {Array.from({ length: LOGIN_KEEP_DAYS_MAX }, (_, i) => i + 1).map((n) => (
            <option key={n} value={String(n)}>
              {n} 日
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={showRanking} onChange={(e) => setShowRanking(e.target.checked)} /> 参加者に、講座の中の順位を見せる
      </label>
      <label className="check">
        <input type="checkbox" checked={allowNickname} onChange={(e) => setAllowNickname(e.target.checked)} /> 参加者がニックネームを申し込める (切ると、呼び名だけ)
      </label>
      <label className="field">
        代表の候補の数
        <select value={candidates} onChange={(e) => setCandidates(e.target.value)}>
          <option value="">決めない (候補なし)</option>
          {Array.from({ length: CANDIDATES_MAX + 1 }, (_, i) => i).map((n) => (
            <option key={n} value={String(n)}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="field">
        <legend>順位表にのせる範囲 (参加者が選べるいちばん広い範囲と、最初の値)</legend>
        <ScopeSelect label="いちばん広い範囲" value={rankingMax} onChange={setRankingMax} options={RANKING_SCOPES} text={RANKING_SCOPE_TEXT} />
        <ScopeSelect label="最初の値" value={rankingDefault} onChange={setRankingDefault} options={RANKING_SCOPES} text={RANKING_SCOPE_TEXT} />
      </fieldset>
      <fieldset className="field">
        <legend>ニックネームを見せる人</legend>
        <ScopeSelect label="いちばん広い範囲" value={nicknameMax} onChange={setNicknameMax} options={NICKNAME_SCOPES} text={NICKNAME_SCOPE_TEXT} />
        <ScopeSelect label="最初の値" value={nicknameDefault} onChange={setNicknameDefault} options={NICKNAME_SCOPES} text={NICKNAME_SCOPE_TEXT} />
        <span className="muted small">「だれでも」にすると、公開の順位表でも、ニックネームが見えます。</span>
      </fieldset>
      {impact.length > 0 ? (
        <div className="card card--warn" role="status">
          {impact.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </div>
      ) : null}
      {problem ? <p className="error">{problem}</p> : null}
      <div className="row">
        {props.onCancel ? (
          <button type="button" className="btn" onClick={props.onCancel} disabled={props.busy}>
            やめる
          </button>
        ) : null}
        <button type="submit" className="btn primary" disabled={props.busy || name.trim() === ''}>
          {props.busy ? '保存しています…' : props.submitLabel}
        </button>
      </div>
    </form>
  );
}

function ScopeSelect<T extends string>(props: { label: string; value: string; onChange: (v: string) => void; options: readonly T[]; text: Record<T, string> }): ReactNode {
  return (
    <label className="field inline">
      {props.label}
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        <option value="">決めない</option>
        {props.options.map((o) => (
          <option key={o} value={o}>
            {props.text[o]}
          </option>
        ))}
      </select>
    </label>
  );
}
