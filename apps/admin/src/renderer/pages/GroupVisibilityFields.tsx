// グループの設定のうち、順位表と名前を見せる範囲: 参加者が自分で選ぶ前の値 (はじめは) と、参加者が選べるいちばん広い範囲 (選べるのは ◯◯ まで)
import {
  DEFAULT_NICKNAME_SCOPE,
  DEFAULT_RANKING_SCOPE,
  NICKNAME_SCOPES,
  NICKNAME_SCOPE_TEXT,
  RANKING_SCOPES,
  RANKING_SCOPE_TEXT,
  checkGroupVisibility,
  type GroupVisibility,
  type NicknameScope,
  type RankingScope,
} from '@league/invite/client';

/** 「選べるのは」の値の言葉 (「選べるのは ◯◯」と続けて読める形) */
const RANKING_MAX_TEXT: Record<RankingScope, string> = {
  none: '「のせない」だけ',
  group: 'グループの順位表まで',
  all: '参加者みんなの順位表まで',
  public: '公開の順位表まで',
};
const NICKNAME_MAX_TEXT: Record<NicknameScope, string> = {
  group: 'グループの人まで',
  all: 'コードを配った参加者みんなまで (一般参加の人には見せない)',
  public: 'だれでもまで',
};
// いちばん広い範囲 (公開・だれでも) は、「どれでも」と同じなので、「選べるのは」には並べない
const RANKING_MAX_OPTIONS = RANKING_SCOPES.filter((s) => s !== 'public');
const NICKNAME_MAX_OPTIONS = NICKNAME_SCOPES.filter((s) => s !== 'public');

/** 決まりの要約 (グループの一覧の 1 行に足す)。決めていないときは空 */
export function visibilitySummary(v: GroupVisibility | undefined): string {
  if (!v) return '';
  const part = (label: string, first: string | undefined, max: string | undefined): string => {
    const words = [first ? `はじめは ${first}` : '', max ? `選べるのは ${max}` : ''].filter(Boolean);
    return words.length ? ` ・ ${label}: ${words.join('、')}` : '';
  };
  return (
    part('順位表', v.rankingDefault && RANKING_SCOPE_TEXT[v.rankingDefault], v.rankingMax && RANKING_MAX_TEXT[v.rankingMax]) +
    part('ニックネーム', v.nicknameDefault && NICKNAME_SCOPE_TEXT[v.nicknameDefault], v.nicknameMax && NICKNAME_MAX_TEXT[v.nicknameMax])
  );
}

/** 正しくないとき (はじめの値が、選べる範囲より広い) の理由。正しければ null */
export const visibilityProblem = (v: GroupVisibility): string | null => checkGroupVisibility(v);

/** 選ぶ欄。空の値 ('') は、決まりを持たないこと (はじめは: だれも決めていないときの値、選べるのは: どれでも) */
function ScopeSelect<S extends string>({ label, aria, value, items, onChange }: { label: string; aria: string; value: S | undefined; items: { value: S | ''; text: string }[]; onChange: (v: S | undefined) => void }) {
  return (
    <label>
      {label}{' '}
      <select className="input" value={value ?? ''} onChange={(ev) => onChange(ev.target.value === '' ? undefined : (ev.target.value as S))} aria-label={aria}>
        {items.map((i) => (
          <option key={i.value} value={i.value}>
            {i.text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 「はじめは」の選択肢: だれも決めていないときの値は、空の値にする (決まりを持たないグループでも、その値が選ばれて見える) */
function firstItems<S extends string>(scopes: readonly S[], text: Record<S, string>, normal: S): { value: S | ''; text: string }[] {
  return scopes.map((s) => (s === normal ? { value: '' as const, text: text[s] } : { value: s, text: text[s] }));
}

/** 「選べるのは」の選択肢: 空の値は「どれでも」 */
function maxItems<S extends string>(scopes: readonly S[], text: Record<S, string>): { value: S | ''; text: string }[] {
  return [{ value: '', text: 'どれでも' }, ...scopes.map((s) => ({ value: s, text: text[s] }))];
}

/** 値を変えたら、ないもの (決まりを持たない) は消して返す */
function set<K extends keyof GroupVisibility>(v: GroupVisibility, key: K, value: GroupVisibility[K] | undefined): GroupVisibility {
  const next = { ...v };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

export function GroupVisibilityFields({ value, onChange }: { value: GroupVisibility; onChange: (v: GroupVisibility) => void }) {
  const problem = visibilityProblem(value);
  return (
    <fieldset className="menu__fieldset">
      <legend>順位表と名前 (参加者が、リーグの画面のマイページで選べます)</legend>
      <strong>順位表にのせる</strong>
      <div className="inline">
        <ScopeSelect<RankingScope>
          label="はじめは"
          aria="順位表にのせる: はじめは"
          value={value.rankingDefault === DEFAULT_RANKING_SCOPE ? undefined : value.rankingDefault}
          items={firstItems(RANKING_SCOPES, RANKING_SCOPE_TEXT, DEFAULT_RANKING_SCOPE)}
          onChange={(v) => onChange(set(value, 'rankingDefault', v))}
        />
        <ScopeSelect<RankingScope>
          label="選べるのは"
          aria="順位表にのせる: 選べるのは"
          value={value.rankingMax}
          items={maxItems(RANKING_MAX_OPTIONS, RANKING_MAX_TEXT)}
          onChange={(v) => onChange(set(value, 'rankingMax', v))}
        />
      </div>
      <strong>ニックネームを見せる人</strong>
      <div className="inline">
        <ScopeSelect<NicknameScope>
          label="はじめは"
          aria="ニックネームを見せる人: はじめは"
          value={value.nicknameDefault === DEFAULT_NICKNAME_SCOPE ? undefined : value.nicknameDefault}
          items={firstItems(NICKNAME_SCOPES, NICKNAME_SCOPE_TEXT, DEFAULT_NICKNAME_SCOPE)}
          onChange={(v) => onChange(set(value, 'nicknameDefault', v))}
        />
        <ScopeSelect<NicknameScope>
          label="選べるのは"
          aria="ニックネームを見せる人: 選べるのは"
          value={value.nicknameMax}
          items={maxItems(NICKNAME_MAX_OPTIONS, NICKNAME_MAX_TEXT)}
          onChange={(v) => onChange(set(value, 'nicknameMax', v))}
        />
      </div>
      {problem ? <p className="menu__note menu__note--error">{problem}</p> : null}
      <p className="menu__note">「はじめは」は、参加者が自分で選ぶまでの値です。「選べるのは」より広い範囲は、参加者も選べません (前に選んでいた人も、そこまでに狭まります)。ニックネームを見せない人には、呼び名が見えます。</p>
    </fieldset>
  );
}
