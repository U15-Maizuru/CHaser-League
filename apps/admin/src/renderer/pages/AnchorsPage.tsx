import { useRef, useState, type FormEvent } from 'react';
import type { AnchorStats, LeagueSettings } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useLeagueSettings } from '../hooks';
import { useConfirm } from '../components/ConfirmProvider';
import { ConvertError, fileToProgram } from '../convert';

const LANGUAGE_TEXT: Record<string, string> = { python: 'Python', javascript: 'JavaScript' };

/** 登録のフォームの中身。rating は入力欄の文字のまま持つ */
interface Draft {
  key: string;
  name: string;
  style: string;
  summary: string;
  rating: string;
  language: string;
  source: string;
  /** プログラムを読んだファイルの名前 (表示用) */
  fileName: string;
}

const EMPTY: Draft = { key: '', name: '', style: '', summary: '', rating: '1600', language: 'python', source: '', fileName: '' };

/**
 * 定義ファイル (*.anchor.json) を読む。手元のファイルから、まとめて入れるため。
 * 形: { key, name, style, summary, rating, language, source }。足りないものは、いまの入力のまま
 */
function readDefinition(text: string, cur: Draft, fileName: string): Draft {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('定義ファイルを読めませんでした (JSON ではありません)');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('定義ファイルの形が正しくありません');
  const s = (k: string): string | undefined => (typeof v[k] === 'string' ? (v[k] as string) : undefined);
  return {
    key: s('key') ?? cur.key,
    name: s('name') ?? cur.name,
    style: s('style') ?? cur.style,
    summary: s('summary') ?? cur.summary,
    rating: typeof v.rating === 'number' ? String(v.rating) : cur.rating,
    language: s('language') ?? cur.language,
    source: s('source') ?? cur.source,
    fileName: s('source') !== undefined ? fileName : cur.fileName,
  };
}

/**
 * 組み込みの AI の登録と差し替え。editing: 差し替える AI (なければ、新しく登録する)。
 * ratings: いまの組み込みの AI のレーティング (最初のレーティングを決める目安に出す)
 */
function AnchorForm({ editing, ratings, onDone, onCancel }: { editing: AnchorStats | null; ratings: readonly number[]; onDone: (s: LeagueSettings, message: string) => void; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(
    editing ? { ...EMPTY, key: editing.key, name: editing.name, style: editing.style, summary: editing.summary, rating: String(editing.initialRating), language: editing.language, source: '' } : EMPTY,
  );
  const [fileError, setFileError] = useState('');
  const [busy, setBusy] = useState(false);
  const { error, run } = useAction();
  const programInput = useRef<HTMLInputElement>(null);
  const definitionInput = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Draft>) => setD((cur) => ({ ...cur, ...patch }));

  const readProgram = async (file: File | undefined) => {
    if (!file) return;
    setFileError('');
    try {
      const p = await fileToProgram(file);
      set({ source: p.source, fileName: file.name, ...(p.language ? { language: p.language } : {}) });
    } catch (e) {
      setFileError(e instanceof ConvertError ? e.message : `ファイルを読めませんでした: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (programInput.current) programInput.current.value = '';
    }
  };

  const readDefinitionFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError('');
    try {
      const next = readDefinition(await file.text(), d, file.name);
      // 差し替えのときは、ID を変えない
      setD(editing ? { ...next, key: editing.key } : next);
    } catch (e) {
      setFileError(e instanceof Error ? e.message : String(e));
    } finally {
      if (definitionInput.current) definitionInput.current.value = '';
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const rating = Number(d.rating);
      setBusy(true);
      try {
        const fields = { name: d.name, style: d.style, summary: d.summary, rating, language: d.language };
        if (editing) {
          const next = await unwrap(bridge.updateAnchor(editing.key, { ...fields, ...(d.source !== '' ? { source: d.source } : {}) }));
          onDone(next, `「${d.name}」を差し替えました${d.source !== '' ? ' (プログラムも差し替えました)' : ''}`);
        } else {
          const next = await unwrap(bridge.addAnchor({ key: d.key, ...fields, source: d.source }));
          onDone(next, `「${d.name}」を登録しました。組み込みの AI を使う設定なら、すぐ対戦に入ります`);
        }
      } finally {
        setBusy(false);
      }
    });
  };

  const ready = !busy && d.name.trim() !== '' && d.style.trim() !== '' && d.summary.trim() !== '' && d.rating.trim() !== '' && (editing !== null || (d.key.trim() !== '' && d.source !== ''));

  return (
    <Card
      title={editing ? `「${editing.name}」を差し替える` : 'AI を登録する'}
      description={
        editing
          ? 'プログラムを選ばなければ、いまのプログラムのままです。プログラムの中身を変えると、レーティングを引き継いで測り直します (試合数と勝敗は 0 に戻ります)。'
          : 'プログラムはサーバーにだけ置き、参加者の画面には出ません。前に同じ ID で使っていた AI があれば、レーティングを引き継ぎます (プログラムが違えば、測り直します)。'
      }
    >
      <ActionMessages error={error} message={null} />
      {fileError ? <Banner tone="error">{fileError}</Banner> : null}
      <p>
        <button type="button" className="btn" onClick={() => definitionInput.current?.click()}>
          定義ファイル (.anchor.json) から読む
        </button>
        <input ref={definitionInput} type="file" accept=".json,application/json" hidden onChange={(e) => void readDefinitionFile(e.target.files?.[0])} aria-label="定義ファイル" />
        <span className="muted small"> 名前・説明・プログラムなどを、まとめて入れます。</span>
      </p>
      <form onSubmit={submit}>
        <label className="field">
          <span>ID</span>
          <input className="input" value={d.key} onChange={(e) => set({ key: e.target.value })} disabled={editing !== null} maxLength={32} spellCheck={false} autoComplete="off" placeholder="例: my_ai" />
          <span className="muted small">英小文字・数字・_ (1〜32 文字)。あとから変えられません。</span>
        </label>
        <label className="field">
          <span>名前</span>
          <input className="input" value={d.name} onChange={(e) => set({ name: e.target.value })} maxLength={20} autoComplete="off" />
        </label>
        <label className="field">
          <span>戦い方 (一言)</span>
          <input className="input" value={d.style} onChange={(e) => set({ style: e.target.value })} maxLength={20} autoComplete="off" />
        </label>
        <label className="field">
          <span>説明 (ランキングに出ます)</span>
          <textarea className="textarea" value={d.summary} onChange={(e) => set({ summary: e.target.value.replace(/\n/g, ' ') })} maxLength={200} rows={2} />
        </label>
        <label className="field">
          <span>最初のレーティング</span>
          <input className="input input--short" type="number" min={100} max={3000} step={1} value={d.rating} onChange={(e) => set({ rating: e.target.value })} />
          <span className="muted small">
            はじめて登録したときだけ使います (参加者は 1500 から始まります)。
            {ratings.length > 0 ? ` 目安: いまの組み込みの AI のレーティングは ${Math.min(...ratings)}〜${Math.max(...ratings)} です。` : ''}
          </span>
        </label>
        <div className="field">
          <span>プログラム{editing ? ' (差し替えるときだけ)' : ''}</span>
          <p>
            <button type="button" className="btn" onClick={() => programInput.current?.click()}>
              ファイルを選ぶ
            </button>
            <input ref={programInput} type="file" accept=".py,.js,.blch,.xml,.txt" hidden onChange={(e) => void readProgram(e.target.files?.[0])} aria-label="プログラムのファイル" />{' '}
            {d.source !== '' ? (
              <span>
                {d.fileName || '(読み込み済み)'} ・ {d.source.split('\n').length} 行 ・{' '}
                <select className="input input--short" value={d.language} onChange={(e) => set({ language: e.target.value })} aria-label="言語">
                  {Object.entries(LANGUAGE_TEXT).map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </span>
            ) : (
              <span className="muted small">{editing ? '選ばなければ、いまのまま' : 'Python (.py) か JavaScript (.js)'}</span>
            )}
          </p>
        </div>
        <button type="submit" className="btn btn--primary" disabled={!ready}>
          {editing ? '差し替える' : '登録する'}
        </button>{' '}
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          やめる
        </button>
      </form>
    </Card>
  );
}

/** 組み込みの AI (組み込みの対戦相手): 使う・使わないの切り替えと、定義・成績。AI の登録・差し替え・削除 */
export function AnchorsPage() {
  const confirm = useConfirm();
  const { value: settings, setValue, error } = useLeagueSettings();
  const { error: actionError, message, run } = useAction();
  /** 開いているフォーム: 'add' は新しく登録、AnchorStats はその AI の差し替え */
  const [form, setForm] = useState<'add' | AnchorStats | null>(null);
  const a = settings?.anchors;

  const remove = (x: AnchorStats) =>
    void run(async () => {
      const ok = await confirm({
        title: `「${x.name}」を消しますか？`,
        message: '対戦から外れ、サーバーからプログラムを消します。成績は残り、同じ ID で登録し直すと、続きから使えます。',
        confirmLabel: '消す',
        level: 'danger',
      });
      if (!ok) return;
      setValue(await unwrap(bridge.deleteAnchor(x.key)));
      if (form !== null && form !== 'add' && form.key === x.key) setForm(null);
      return `「${x.name}」を消しました`;
    });

  const saveDefinition = (x: AnchorStats) =>
    void run(async () => {
      const saved = await unwrap(bridge.saveAnchorDefinition(x.key));
      return saved ? `「${x.name}」の定義ファイルを保存しました: ${saved.path} (プログラムが入っています。共有しないでください)` : undefined;
    });

  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />
      {a ? (
        <>
          <Card
            title="組み込みの AI を使う"
            description={`対戦相手として使う AI です。ランキングには別枠で並び、参加者と同じく、試合でレーティングが動きます。参加者がいないときは、AI どうしで対戦します。使わなくしても、成績は残ります。(環境変数 LEAGUE_ANCHORS の既定: ${a.defaultEnabled ? '使う' : '使わない'})`}
          >
            <p>
              <span className={a.enabled ? 'status status--active' : 'status'}>{a.enabled ? '使用中' : '未使用'}</span>
            </p>
            <button
              type="button"
              className={a.enabled ? 'btn btn--warn' : 'btn btn--primary'}
              onClick={() =>
                void run(async () => {
                  if (a.enabled && !(await confirm({ title: '組み込みの AI を使わなくしますか？', message: '参加者が少ないときは、試合ができなくなります。', confirmLabel: '使わない', level: 'warn' }))) return;
                  setValue(await unwrap(bridge.setAnchorsEnabled(!a.enabled)));
                  return a.enabled ? '組み込みの AI を使わないようにしました' : '組み込みの AI を使うようにしました';
                })
              }
            >
              {a.enabled ? '使わない' : '使う'}
            </button>
          </Card>

          <p className="muted small">
            段階 (Lv.) は、強さの低い順に自動で付きます (ランキングと同じ並び)。AI を追加したときや、試合で強さの順が入れ替わったときは、付け直されます。
            「同梱」はリーグに入っている AI、「登録」はここから登録した AI (プログラムはサーバーにだけあります) です。
            「保存」で、定義ファイル (.anchor.json) を手元に保存できます。「定義ファイルから読む」で、そのまま登録し直せます (ほかのサーバーにも)。
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>段階</th>
                  <th>名前</th>
                  <th>戦い方</th>
                  <th>レーティング</th>
                  <th>試合</th>
                  <th>勝ち / 引き分け / 負け</th>
                  <th>種類</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {a.list.map((x) => (
                  <tr key={x.id} className={a.enabled ? undefined : 'row--dim'}>
                    <td>Lv.{x.level}</td>
                    <td>
                      {x.name}
                      <div className="muted small">{x.key}</div>
                    </td>
                    <td>
                      {x.style}
                      <div className="muted small">{x.summary}</div>
                    </td>
                    <td>
                      {x.rating}
                      <div className="muted small">最初 {x.initialRating}</div>
                    </td>
                    <td>{x.games}</td>
                    <td>
                      {x.wins} / {x.draws} / {x.losses}
                    </td>
                    <td>
                      {x.builtIn ? '同梱' : '登録'}
                      <div className="muted small">{LANGUAGE_TEXT[x.language] ?? x.language}</div>
                    </td>
                    <td className="nowrap">
                      <div className="inline inline--nowrap">
                        <button type="button" className="btn btn--mini" title="ID・名前・説明・最初のレーティング・プログラムを、.anchor.json に保存する" onClick={() => saveDefinition(x)}>
                          保存
                        </button>
                        {x.builtIn ? null : (
                          <>
                            <button type="button" className="btn btn--mini" onClick={() => setForm(x)}>
                              差し替え
                            </button>
                            <button type="button" className="btn btn--mini btn--danger" onClick={() => remove(x)}>
                              消す
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {form === null ? (
            <p>
              <button type="button" className="btn btn--primary" onClick={() => setForm('add')}>
                AI を登録する
              </button>
            </p>
          ) : (
            <AnchorForm
              key={form === 'add' ? 'add' : form.key}
              editing={form === 'add' ? null : form}
              ratings={a.list.map((x) => x.rating)}
              onCancel={() => setForm(null)}
              onDone={(next, text) => {
                setValue(next);
                setForm(null);
                void run(async () => text);
              }}
            />
          )}
        </>
      ) : null}
    </>
  );
}
