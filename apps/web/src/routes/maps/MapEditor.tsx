// マップエディタ。画面の使い方 (layout.css の方針):
//   固定: 見出しの操作ボタン、道具のパレット、マップ (画面に収まる大きさ)
//   スクロール: 設定・チェックの欄 (右、狭い画面ではシート)、マイマップの一覧、拡大したときのマップ (手のひらで動かす)
// 作りかけは自動で残り、「ほぞん」でマイマップに残せる。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  createEmptyMap,
  editorMapFromFile,
  editorMapFromLegacy,
  editorMapToFile,
  isLegacyMapJson,
  resizeMap,
  type EditorMap,
  type Symmetry,
} from '@blockly-chaser/engine';
import { MapPreview } from '../../components/MapPreview';
import { downloadBlob } from '../../blockly/files';
import { uploadMap } from '../../lib/api';
import { useNarrow } from '../../hooks/useNarrow';
import { deleteSaved, listSaved, saveMap, type SavedMap } from '../../lib/mapStore';
import { Inspector } from './Inspector';
import { MapCanvas, type Brush, type Material } from './MapCanvas';
import { Palette } from './Palette';
import { useMapEditor } from './useMapEditor';
import './maps.css';

const ZOOM_STEPS = [1, 1.5, 2, 3, 4];

export function MapEditor() {
  const navigate = useNavigate();
  const narrow = useNarrow();
  const ed = useMapEditor();
  const [material, setMaterial] = useState<Material>('block');
  const [brush, setBrush] = useState<Brush>('pen');
  const [symmetry, setSymmetry] = useState<Symmetry>('none');
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<'settings' | 'mymaps' | null>(null);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedMap[]>(() => listSaved());

  const say = (text: string, bad = false) => setStatus({ text, bad });

  // 拡大をやめたら、手のひらは使えない
  useEffect(() => {
    if (zoom === 1 && brush === 'hand') setBrush('pen');
  }, [zoom, brush]);

  // Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'z') {
        e.preventDefault();
        ed.undo();
      } else if (e.key === 'y') {
        e.preventDefault();
        ed.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ed]);

  const payload = useCallback(() => {
    const n = ed.name.trim();
    return { name: n, turn: ed.map.turns, map: editorMapToFile(ed.map, n) };
  }, [ed.map, ed.name]);

  const createRoom = async () => {
    if (!ed.name.trim()) {
      setPanel('settings');
      return say('マップの なまえを いれてください', true);
    }
    setBusy(true);
    say('つくっています…');
    const res = await uploadMap(payload());
    setBusy(false);
    if (res.ok) void navigate(`/battle?select=${encodeURIComponent(res.room_id)}`);
    else say(res.errors.join(' / '), true);
  };

  const download = () => {
    const n = ed.name.trim() || 'my_map';
    downloadBlob(JSON.stringify({ ...payload(), name: n }, null, 2), `${n.replace(/[\\/:*?"<>|]/g, '_')}.json`, 'application/json');
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    let json: any;
    try {
      json = JSON.parse(await file.text());
    } catch {
      return say('JSON を よみこめませんでした', true);
    }
    let next: EditorMap;
    if (json?.map && typeof json.map === 'object') next = editorMapFromFile(json.map);
    else if (isLegacyMapJson(json)) next = editorMapFromLegacy(json);
    else return say('マップの データが みつかりませんでした', true);
    if (typeof json.name === 'string') ed.setName(json.name.slice(0, 30));
    ed.replace(next);
    ed.setSavedId(undefined);
    say('よみこみました');
  };

  const saveToMyMaps = () => {
    const n = ed.name.trim() || 'マイマップ';
    ed.setSavedId(saveMap(n, editorMapToFile(ed.map, n), ed.savedId));
    setSaved(listSaved());
    say(`「${n}」を マイマップに ほぞんしました`);
  };

  const openSaved = (m: SavedMap) => {
    ed.replace(editorMapFromFile(m.file));
    ed.setName(m.name);
    ed.setSavedId(m.id);
    setPanel(null);
    say(`「${m.name}」を ひらきました`);
  };

  const inspector = (
    <Inspector
      map={ed.map}
      name={ed.name}
      onName={ed.setName}
      onTurns={ed.setTurns}
      onReplace={ed.replace}
      onResize={(w, h) => ed.commit(resizeMap(ed.map, w, h))}
      onLoadFile={(f) => void loadFile(f)}
      onDownload={download}
      onClear={() => ed.commit(createEmptyMap(ed.map.width, ed.map.height, ed.map.turns))}
    />
  );

  const zoomIndex = ZOOM_STEPS.indexOf(zoom);
  const palette = useMemo(
    () => (
      <Palette material={material} brush={brush} symmetry={symmetry} canPan={zoom > 1} onMaterial={setMaterial} onBrush={setBrush} onSymmetry={setSymmetry} />
    ),
    [material, brush, symmetry, zoom],
  );

  return (
    <div className="page maps">
      <header className="page__head maps__head">
        <h1 className="page-title">マップ</h1>
        <div className="maps__tools">
          <button className="btn" onClick={ed.undo} disabled={!ed.canUndo} aria-label="元に戻す">
            ↶ もどす
          </button>
          <button className="btn" onClick={ed.redo} disabled={!ed.canRedo} aria-label="やり直す">
            ↷ やりなおす
          </button>
          <div className="zoom" role="group" aria-label="大きさの表示">
            <button className="btn" onClick={() => setZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)]!)} disabled={zoomIndex <= 0} aria-label="小さくする">
              －
            </button>
            <button className="btn zoom__fit" onClick={() => setZoom(1)} aria-label="ぴったりに もどす">
              {Math.round(zoom * 100)}%
            </button>
            <button className="btn" onClick={() => setZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)]!)} disabled={zoomIndex >= ZOOM_STEPS.length - 1} aria-label="大きくする">
              ＋
            </button>
          </div>
        </div>
        <div className="maps__actions">
          {narrow && (
            <button className="btn" onClick={() => setPanel('settings')}>
              ⚙ せってい
            </button>
          )}
          <button className="btn" onClick={() => setPanel('mymaps')}>
            📚 マイマップ
          </button>
          <button className="btn" onClick={saveToMyMaps}>
            💾 ほぞん
          </button>
          <button className="btn btn--primary" onClick={() => void createRoom()} disabled={busy}>
            ⚔️ たいせんの へやを つくる
          </button>
        </div>
      </header>

      {status && (
        <p className={status.bad ? 'maps__msg maps__msg--bad' : 'maps__msg'} role="status">
          {status.text}
        </p>
      )}

      <div className="maps__main">
        {!narrow && <div className="maps__palette">{palette}</div>}
        <div className="maps__stage">
          <MapCanvas shown={ed.shown} base={ed.map} material={material} brush={brush} symmetry={symmetry} zoom={zoom} onDraft={ed.setDraft} onCommit={ed.commit} />
        </div>
        {!narrow && <aside className="maps__panel scroll card">{inspector}</aside>}
      </div>
      {narrow && <div className="maps__palette maps__palette--bottom">{palette}</div>}

      {panel === 'settings' && (
        <Sheet title="マップの せってい" onClose={() => setPanel(null)}>
          {inspector}
        </Sheet>
      )}
      {panel === 'mymaps' && (
        <Sheet title="マイマップ" onClose={() => setPanel(null)}>
          {saved.length === 0 ? (
            <p className="maps__empty">まだ ありません。「ほぞん」を おすと、ここに ならびます。</p>
          ) : (
            <ul className="mymaps">
              {saved.map((m) => (
                <li key={m.id} className="mymaps__item">
                  <MapPreview {...previewOf(m)} />
                  <div className="mymaps__body">
                    <strong>{m.name}</strong>
                    <span className="mymaps__meta">
                      {m.file.width}×{m.file.height} ・ {new Date(m.updatedAt).toLocaleDateString('ja-JP')}
                    </span>
                    <div className="mymaps__actions">
                      <button className="btn btn--primary" onClick={() => openSaved(m)}>
                        ひらく
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          if (window.confirm(`「${m.name}」を けしますか？`)) {
                            deleteSaved(m.id);
                            if (ed.savedId === m.id) ed.setSavedId(undefined);
                            setSaved(listSaved());
                          }
                        }}
                      >
                        けす
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Sheet>
      )}
    </div>
  );
}

function previewOf(m: SavedMap) {
  const e = editorMapFromFile(m.file);
  return { cells: e.cells, cool: e.cool, hot: e.hot };
}

function Sheet({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="overlay__card overlay__card--sheet" onClick={(e) => e.stopPropagation()}>
        <h2 className="sheet__title">{title}</h2>
        <div className="sheet__body">{children}</div>
        <button className="btn" onClick={onClose}>
          とじる
        </button>
      </div>
    </div>
  );
}
