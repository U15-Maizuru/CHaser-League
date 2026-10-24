// マップエディタ (旧版の /map-editor)。マスを塗ってマップを作り、ダウンロードするか、対戦のルームとして作る。
// 指でなぞって塗れるように、ポインタ操作で塗る。1回なぞった範囲は、元に戻すとき1回分として戻る。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  createEmptyMap,
  editorMapFromFile,
  editorMapFromLegacy,
  editorMapToFile,
  isLegacyMapJson,
  paint,
  randomEditorMap,
  resizeMap,
  MAP_SIZE_MAX,
  MAP_SIZE_MIN,
  TURN_MAX,
  TURN_MIN,
  type EditorMap,
  type Symmetry,
  type Tool,
} from '@blockly-chaser/engine';
import { uploadMap } from '../lib/api';
import { downloadBlob } from '../blockly/files';
import './Maps.css';

const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: 'floor', label: '床', icon: '⬜' },
  { id: 'block', label: 'ブロック', icon: '🪨' },
  { id: 'item', label: 'アイテム', icon: '🌻' },
  { id: 'cool', label: 'COOL', icon: '🔵' },
  { id: 'hot', label: 'HOT', icon: '🔴' },
];

const SYMMETRIES: { id: Symmetry; label: string }[] = [
  { id: 'none', label: '通常' },
  { id: 'mirror', label: 'ミラー' },
  { id: 'rotate', label: '回転対称' },
];

const clampInt = (v: string, lo: number, hi: number, fallback: number): number => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : Math.max(lo, Math.min(hi, n));
};

export function Maps() {
  const navigate = useNavigate();
  const [map, setMap] = useState<EditorMap>(() => createEmptyMap(15, 17, 100));
  const [name, setName] = useState('マイマップ');
  const [tool, setTool] = useState<Tool>('block');
  const [sym, setSym] = useState<Symmetry>('none');
  const [size, setSize] = useState({ w: '15', h: '17' });
  const [counts, setCounts] = useState({ blocks: '20', items: '35' });
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const undo = useRef<EditorMap[]>([]);
  const redo = useRef<EditorMap[]>([]);
  const [, bump] = useState(0);
  const painting = useRef(false);
  const lastCell = useRef<string>('');
  const gridRef = useRef<HTMLDivElement>(null);

  /** 変更する前の状態を、元に戻せるように覚える */
  const commit = useCallback((next: EditorMap) => {
    undo.current.push(map);
    if (undo.current.length > 100) undo.current.shift();
    redo.current = [];
    setMap(next);
    bump((n) => n + 1);
  }, [map]);

  const cellAt = (e: React.PointerEvent): { x: number; y: number } | null => {
    // 指でなぞると、最初に触ったマスに操作が固定されるので、座標から今いるマスを求める
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-x]');
    if (!el || !gridRef.current?.contains(el)) return null;
    return { x: Number(el.dataset.x), y: Number(el.dataset.y) };
  };

  const onDown = (e: React.PointerEvent) => {
    const c = cellAt(e);
    if (!c) return;
    painting.current = true;
    lastCell.current = `${c.x},${c.y}`;
    gridRef.current?.setPointerCapture(e.pointerId);
    commit(paint(map, c.x, c.y, tool, sym));
    e.preventDefault();
  };

  const onMove = (e: React.PointerEvent) => {
    if (!painting.current) return;
    const c = cellAt(e);
    if (!c || lastCell.current === `${c.x},${c.y}`) return;
    lastCell.current = `${c.x},${c.y}`;
    // なぞっている間は、同じ操作として続けて塗る (元に戻すのは1回分)
    setMap((m) => paint(m, c.x, c.y, tool, sym));
  };

  const onUp = () => {
    painting.current = false;
  };

  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(map);
    setMap(prev);
    bump((n) => n + 1);
  };
  const doRedo = () => {
    const next = redo.current.pop();
    if (!next) return;
    undo.current.push(map);
    setMap(next);
    bump((n) => n + 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'z') {
        e.preventDefault();
        doUndo();
      } else if (e.key === 'y') {
        e.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const say = (text: string, bad = false) => setStatus({ text, bad });

  const applySize = () => {
    const w = clampInt(size.w, MAP_SIZE_MIN, MAP_SIZE_MAX, map.width);
    const h = clampInt(size.h, MAP_SIZE_MIN, MAP_SIZE_MAX, map.height);
    commit(resizeMap(map, w, h));
    setSize({ w: String(w), h: String(h) });
  };

  const generate = () => {
    const next = randomEditorMap({
      width: map.width,
      height: map.height,
      turns: map.turns,
      blocks: clampInt(counts.blocks, 0, 400, 20),
      items: clampInt(counts.items, 0, 400, 35),
      symmetric: true,
    });
    commit(next);
    say('ランダムマップを つくりました');
  };

  const load = async (file: File | undefined) => {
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
    if (typeof json.name === 'string') setName(json.name.slice(0, 30));
    commit(next);
    setSize({ w: String(next.width), h: String(next.height) });
    say('よみこみました');
  };

  const payload = () => ({ name: name.trim(), turn: map.turns, map: editorMapToFile(map, name.trim()) });

  const download = () => {
    const n = name.trim() || 'my_map';
    downloadBlob(JSON.stringify({ ...payload(), name: n }, null, 2), `${n.replace(/[\\/:*?"<>|]/g, '_')}.json`, 'application/json');
  };

  const createRoom = async () => {
    if (!name.trim()) return say('マップの なまえを いれてください', true);
    setBusy(true);
    say('つくっています…');
    const res = await uploadMap(payload());
    setBusy(false);
    if (res.ok) navigate(`/battle?select=${encodeURIComponent(res.room_id)}`);
    else say(res.errors.join(' / '), true);
  };

  const missing = [!map.cool && 'COOL', !map.hot && 'HOT'].filter(Boolean);
  const cols = map.width;

  return (
    <div className="maps">
      <header className="maps__head">
        <h1 className="page-title">マップ</h1>
        <div className="maps__undo">
          <button className="btn" onClick={doUndo} disabled={undo.current.length === 0} aria-label="元に戻す">
            ↶ もどす
          </button>
          <button className="btn" onClick={doRedo} disabled={redo.current.length === 0} aria-label="やり直す">
            ↷ やりなおす
          </button>
        </div>
      </header>

      <div className="maps__body">
        <div className="maps__gridwrap">
          <div
            ref={gridRef}
            className="egrid"
            style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, ['--ratio' as string]: map.width / map.height, aspectRatio: `${map.width} / ${map.height}` }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            role="application"
            aria-label="マップの編集 (マスを ひとつずつ たっぷ、またはなぞって ぬります)"
          >
            {map.cells.flatMap((row, y) =>
              row.map((v, x) => {
                const who = map.cool && map.cool.x === x && map.cool.y === y ? 'cool' : map.hot && map.hot.x === x && map.hot.y === y ? 'hot' : null;
                return (
                  <div key={`${x},${y}`} data-x={x} data-y={y} className={`ecell ecell--${who ?? (v === 2 ? 'block' : v === 3 ? 'item' : 'floor')}`}>
                    {who === 'cool' && <img src="/images/cool.png" alt="COOL" draggable={false} />}
                    {who === 'hot' && <img src="/images/hot.png" alt="HOT" draggable={false} />}
                    {!who && v === 2 && <img src="/images/wall.png" alt="" draggable={false} />}
                    {!who && v === 3 && <img src="/images/hart.png" alt="" draggable={false} />}
                  </div>
                );
              }),
            )}
          </div>
        </div>

        <aside className="maps__panel card">
          <label className="field">
            マップの なまえ
            <input className="input" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="マイマップ" />
          </label>
          <div className="field-row">
            <label className="field">
              ターン
              <input className="input" type="number" min={TURN_MIN} max={TURN_MAX} value={map.turns} onChange={(e) => setMap({ ...map, turns: clampInt(e.target.value, TURN_MIN, TURN_MAX, map.turns) })} />
            </label>
            <label className="field">
              よこ
              <input className="input" type="number" min={MAP_SIZE_MIN} max={MAP_SIZE_MAX} value={size.w} onChange={(e) => setSize({ ...size, w: e.target.value })} />
            </label>
            <label className="field">
              たて
              <input className="input" type="number" min={MAP_SIZE_MIN} max={MAP_SIZE_MAX} value={size.h} onChange={(e) => setSize({ ...size, h: e.target.value })} />
            </label>
            <button className="btn" onClick={applySize}>
              大きさを かえる
            </button>
          </div>

          <div className="tools" role="radiogroup" aria-label="ぬる もの">
            {TOOLS.map((t) => (
              <button key={t.id} role="radio" aria-checked={tool === t.id} className={`tool${tool === t.id ? ' tool--on' : ''}`} onClick={() => setTool(t.id)}>
                <span aria-hidden="true">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>

          <div className="seg" role="radiogroup" aria-label="たいしょう">
            {SYMMETRIES.map((s) => (
              <button key={s.id} role="radio" aria-checked={sym === s.id} className="seg__btn" aria-selected={sym === s.id} onClick={() => setSym(s.id)}>
                {s.label}
              </button>
            ))}
          </div>

          <div className="field-row">
            <label className="field">
              ブロック
              <input className="input" type="number" min={0} max={400} value={counts.blocks} onChange={(e) => setCounts({ ...counts, blocks: e.target.value })} />
            </label>
            <label className="field">
              アイテム
              <input className="input" type="number" min={0} max={400} value={counts.items} onChange={(e) => setCounts({ ...counts, items: e.target.value })} />
            </label>
            <button className="btn" onClick={generate}>
              🎲 ランダムに つくる
            </button>
          </div>

          <div className="field-row">
            <label className="btn">
              📂 マップを よみこむ
              <input type="file" accept=".json" hidden onChange={(e) => void load(e.target.files?.[0]).then(() => (e.target.value = ''))} />
            </label>
            <button className="btn" onClick={() => commit(createEmptyMap(map.width, map.height, map.turns))}>
              ぜんぶ けす
            </button>
          </div>

          {missing.length > 0 && <p className="maps__warn">{missing.join(' と ')} の いちが きまっていません。たいせんの たびに ランダムに おかれます。</p>}

          <div className="field-row maps__final">
            <button className="btn btn--primary btn--big" onClick={() => void createRoom()} disabled={busy}>
              ⚔️ たいせんの へやを つくる
            </button>
            <button className="btn btn--big" onClick={download}>
              💾 ダウンロード
            </button>
          </div>
          {status && (
            <p className={status.bad ? 'maps__msg maps__msg--bad' : 'maps__msg'} role="status">
              {status.text}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
