// 設定。旧版の「オプション」(システム / サウンド / プログラミング / データのリセット) を1画面にまとめた。
// ページは固定し、設定の項目だけがこの枠の中でスクロールする。

import { useEffect, useMemo, useState } from 'react';
import { changeLang, LANG_LABEL, t, tf, type Lang } from '../i18n';
import { resetData, type ResetKind } from '../lib/dataReset';
import { loadSettings, saveSettings, type Settings, type Theme } from '../lib/settings';
import type { BlockLook } from '../blockly/setup';
import { applyTheme } from '../lib/theme';
import { downloadBlob, LoadError } from '../blockly/files';
import { programFileToPython } from '../blockly/headless';
import { stopPreview, togglePreview } from '../lib/sound';
import { STAGES } from '../tutorial/data';
import './Settings.css';

const BUILTIN_TRACKS = ['01.mp3', '02.mp3'];

/** サーバーにある曲 (なければ同梱の曲だけ) */
function useTracks(): string[] {
  const [extra, setExtra] = useState<string[]>([]);
  useEffect(() => {
    fetch('/api/bgm')
      .then((r) => (r.ok ? r.json() : []))
      .then((list: unknown) => Array.isArray(list) && setExtra(list.filter((x): x is string => typeof x === 'string' && /\.(mp3|ogg|wav|m4a)$/i.test(x))))
      .catch(() => undefined); // サーバーがなくても、同梱の曲は選べる
  }, []);
  return useMemo(() => [...new Set([...BUILTIN_TRACKS, ...extra])], [extra]);
}

const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: t('ダーク') },
  { id: 'light', label: t('ライト') },
  { id: 'system', label: t('端末に合わせる') },
];

const BLOCK_LOOKS: { id: BlockLook; label: string }[] = [
  { id: 'scratch', label: t('Scratch風') },
  { id: 'classic', label: t('クラシック') },
];

const RESETS: { kind: ResetKind; title: string; note: string; confirm: string }[] = [
  { kind: 'options', title: t('オプションのデータ'), note: t('言葉・音・実行の設定を、最初の状態に戻します。'), confirm: t('オプションのデータを消しますか？') },
  { kind: 'tutorial', title: t('学ぶのデータ'), note: t('クリアした記録と、ステージごとのコードを消します。'), confirm: t('学ぶのデータ（クリアの記録）を消しますか？') },
  { kind: 'programs', title: t('プログラミングのデータ'), note: t('直前に実行したブロックと、Python のコードを消します。'), confirm: t('プログラミングのデータを消しますか？') },
  { kind: 'maps', title: t('マイマップ'), note: t('保存したマップと、作りかけのマップを消します。'), confirm: t('マイマップを全部消しますか？') },
];

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [message, setMessage] = useState<string | null>(null);
  const [playing, setPlaying] = useState<'game' | 'result' | null>(null);
  const tracks = useTracks();

  useEffect(() => () => stopPreview(), []);

  const update = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  const preview = (kind: 'game' | 'result') => {
    setPlaying(togglePreview(kind, settings) ? kind : null);
  };

  const reset = (r: (typeof RESETS)[number]) => {
    if (!window.confirm(r.confirm)) return;
    const n = resetData(r.kind, localStorage, STAGES.map((s) => s.id));
    setMessage(tf('{n} 件のデータを消しました。', { n }));
    if (r.kind === 'options') location.reload(); // 言葉などをすぐ元に戻す
    else setSettings(loadSettings());
  };

  // 保存したブロックのファイルを、Python のファイルにして保存する
  const convert = async (file: File | undefined) => {
    if (!file) return;
    try {
      const code = await programFileToPython(file, settings.lang);
      if (!code.trim()) return setMessage(t('ブロックがありませんでした。'));
      downloadBlob(code, file.name.replace(/\.[^./\\]+$/, '') + '.py', 'text/x-python');
      setMessage(tf('「{name}」を Python に変換しました。', { name: file.name }));
    } catch (e) {
      setMessage(e instanceof LoadError ? e.message : t('ファイルを読み込めませんでした'));
    }
  };

  const trackLabel = (name: string): string => (name === '' ? t('既定') : name);

  return (
    <div className="page settings">
      <header className="page__head">
        <h1 className="page-title">{t('設定')}</h1>
      </header>

      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}

      <div className="settings__body scroll">
        <section className="card settings__group" aria-labelledby="set-look">
          <h2 id="set-look">{t('見た目')}</h2>
          <span className="settings__sub">{t('画面の明るさ')}</span>
          <div className="theme-pick" role="radiogroup" aria-label={t('画面の明るさ')}>
            {THEMES.map((th) => (
              <button
                key={th.id}
                className="theme-pick__btn"
                role="radio"
                aria-checked={settings.theme === th.id}
                onClick={() => {
                  update({ theme: th.id });
                  applyTheme(th.id);
                }}
              >
                <span className={`theme-pick__sample theme-pick__sample--${th.id}`} aria-hidden="true" />
                {th.label}
              </button>
            ))}
          </div>
          <small className="settings__note">{t('「端末に合わせる」は、パソコンやタブレットの設定 (ダークモード) に合わせて切り替わります。')}</small>
          <div className="settings__item">
            <span className="settings__label">{t('ブロックの見た目')}</span>
            <div className="seg" role="radiogroup" aria-label={t('ブロックの見た目')}>
              {BLOCK_LOOKS.map((l) => (
                <button key={l.id} className="seg__btn" role="radio" aria-checked={settings.blockLook === l.id} onClick={() => update({ blockLook: l.id })}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <small className="settings__note">{t('ブロックの形と色、ブロックの一覧の並び方が変わります。作ったプログラムは、どちらでもそのまま使えます。')}</small>
        </section>

        <section className="card settings__group" aria-labelledby="set-system">
          <h2 id="set-system">{t('言葉と保存')}</h2>
          <div className="settings__item">
            <span className="settings__label">{t('表示する言葉')}</span>
            <div className="seg" role="radiogroup" aria-label={t('表示する言葉')}>
              {(['ja', 'ja-k'] as Lang[]).map((l) => (
                <button key={l} className="seg__btn" role="radio" aria-checked={settings.lang === l} onClick={() => changeLang(l)}>
                  {LANG_LABEL[l]}
                </button>
              ))}
            </div>
          </div>
          <label className="settings__item settings__check">
            <input type="checkbox" checked={settings.autoSave} onChange={(e) => update({ autoSave: e.target.checked })} />
            <span>
              {t('自動保存')}
              <small>{t('実行したときに、ブロックを自動で覚えておきます。')}</small>
            </span>
          </label>
        </section>

        <section className="card settings__group" aria-labelledby="set-program">
          <h2 id="set-program">{t('プログラムの実行')}</h2>
          <label className="settings__item settings__check">
            <input type="checkbox" checked={settings.slowMode} onChange={(e) => update({ slowMode: e.target.checked })} />
            <span>
              {t('ゆっくり実行する')}
              <small>{t('ブロックを 1 つずつ光らせながら動かします。動きを目で追いたいときに。')}</small>
            </span>
          </label>
        </section>

        <section className="card settings__group" aria-labelledby="set-sound">
          <h2 id="set-sound">{t('音')}</h2>
          <label className="settings__item settings__check">
            <input type="checkbox" checked={settings.sound} onChange={(e) => update({ sound: e.target.checked })} />
            <span>
              {t('BGM と効果音を出す')}
              <small>{t('対戦中の BGM、結果の音、ステージクリアの音です。')}</small>
            </span>
          </label>
          <label className="settings__item">
            <span className="settings__label">{t('音量')}</span>
            <input type="range" min={1} max={100} step={1} value={settings.volume} disabled={!settings.sound} onChange={(e) => update({ volume: Number(e.target.value) })} aria-label={t('音量')} />
            <output>{settings.volume}</output>
          </label>
          {(
            [
              ['game', t('対戦中の BGM'), settings.gameBgm],
              ['result', t('結果の音'), settings.resultBgm],
            ] as const
          ).map(([kind, label, value]) => (
            <div className="settings__item" key={kind}>
              <label className="settings__label" htmlFor={`bgm-${kind}`}>
                {label}
              </label>
              <select id={`bgm-${kind}`} className="select" value={value} disabled={!settings.sound} onChange={(e) => update(kind === 'game' ? { gameBgm: e.target.value } : { resultBgm: e.target.value })}>
                {['', ...tracks].map((name) => (
                  <option key={name} value={name}>
                    {trackLabel(name)}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={!settings.sound} onClick={() => preview(kind)} aria-pressed={playing === kind}>
                {playing === kind ? t('■ 止める') : t('▶ 試し聴き')}
              </button>
            </div>
          ))}
        </section>

        <section className="card settings__group" aria-labelledby="set-data">
          <h2 id="set-data">{t('データのリセット')}</h2>
          {RESETS.map((r) => (
            <div className="settings__item" key={r.kind}>
              <span className="settings__label">
                {r.title}
                <small>{r.note}</small>
              </span>
              <button className="btn btn--danger" onClick={() => reset(r)}>
                {t('リセット')}
              </button>
            </div>
          ))}
        </section>

        <section className="card settings__group" aria-labelledby="set-convert">
          <h2 id="set-convert">{t('ブロックを Python に変換')}</h2>
          <div className="settings__item">
            <span className="settings__label">
              {t('保存したブロックのファイル')}
              <small>{t('.blch / .json / .xml を Python のコードにして保存します。')}</small>
            </span>
            <label className="btn">
              {t('ファイルを選ぶ')}
              <input type="file" accept=".blch,.zip,.json,.xml" hidden onChange={(e) => void convert(e.target.files?.[0]).then(() => (e.target.value = ''))} />
            </label>
          </div>
        </section>

        <section className="card settings__group" aria-labelledby="set-about">
          <h2 id="set-about">{t('このアプリについて')}</h2>
          <p className="settings__about">
            {t('ブロックや Python で CHaser を遊ぶアプリです。')}
          </p>
        </section>
      </div>
    </div>
  );
}
