import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useNarrow } from '../../hooks/useNarrow';
import { MapPreview } from '../../components/MapPreview';
import { fetchRoom, fetchRooms, uploadMap, type RoomDetail, type RoomSummary } from '../../lib/api';
import { CPU_LEVELS, DEFAULT_CPU_LEVEL, groupRooms, normalizeToken, type MapEntry } from '../../lib/rooms';
import './battle.css';

type Mode = 'cpu' | 'vs';
type Side = 'cool' | 'hot';

const MAX_UPLOAD_BYTES = 50 * 1024;

export function Lobby() {
  const navigate = useNavigate();
  const narrow = useNarrow();
  const [params] = useSearchParams();
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(params.get('select'));
  const [uploadMsg, setUploadMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [codeInput, setCodeInput] = useState('');

  const reload = useCallback(async () => {
    try {
      setRooms(await fetchRooms());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ルーム一覧を取得できませんでした');
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const grouped = useMemo(() => (rooms ? groupRooms(rooms) : { presets: [], uploads: [] }), [rooms]);
  const all = useMemo(() => [...grouped.presets, ...grouped.uploads], [grouped]);
  const selected = all.find((e) => e.room.id === selectedId) ?? null;

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) return setUploadMsg({ text: '.json ファイルを選んでください', bad: true });
    if (file.size > MAX_UPLOAD_BYTES) return setUploadMsg({ text: '50 KB 以下のファイルにしてください', bad: true });
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      return setUploadMsg({ text: 'JSON の読み込みに失敗しました', bad: true });
    }
    setUploadMsg({ text: 'アップロード中…', bad: false });
    const res = await uploadMap(json);
    if (res.ok) {
      setUploadMsg({ text: `アップロードしました。ルームコード: ${res.shortCode}`, bad: false });
      await reload();
      setSelectedId(res.room_id);
    } else {
      setUploadMsg({ text: res.errors.join(' / '), bad: true });
    }
  };

  const joinByCode = () => {
    const code = codeInput.trim().toUpperCase();
    if (!code) return;
    const id = `upload_${code}`;
    if (all.some((e) => e.room.id === id)) setSelectedId(id);
    else setUploadMsg({ text: `ルームコード ${code} は見つかりません`, bad: true });
  };

  return (
    <div className="page battle">
      <header className="page__head battle__head">
        <h1 className="page-title">たたかう</h1>
        <button className="btn" onClick={() => void reload()}>
          ↻ こうしん
        </button>
      </header>

      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      {rooms === null && !error && <p>よみこみ中…</p>}

      <div className="page__split battle__layout">
        <div className="battle__list scroll">
          <h2 className="battle__h2">マップをえらぶ</h2>
          <RoomCards entries={grouped.presets} selectedId={selectedId} onSelect={setSelectedId} />

          <h2 className="battle__h2">じぶんのマップ</h2>
          {grouped.uploads.length > 0 && <RoomCards entries={grouped.uploads} selectedId={selectedId} onSelect={setSelectedId} />}
          <div className="card battle__upload">
            <div className="battle__row">
              <label className="battle__label" htmlFor="room-code">
                ルームコードで入る
              </label>
              <input
                id="room-code"
                className="input input--code"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/[^0-9a-zA-Z]/g, ''))}
                placeholder="例: A7F3C1"
                onKeyDown={(e) => e.key === 'Enter' && joinByCode()}
              />
              <button className="btn" onClick={joinByCode}>
                入る
              </button>
            </div>
            <div className="battle__row">
              <Link className="btn" to="/maps">
                マップを作る
              </Link>
              <label className="btn">
                マップをアップロード
                <input type="file" accept=".json" hidden onChange={(e) => void onUpload(e.target.files?.[0]).then(() => (e.target.value = ''))} />
              </label>
            </div>
            {uploadMsg && (
              <p className={uploadMsg.bad ? 'battle__msg battle__msg--bad' : 'battle__msg'} role="status">
                {uploadMsg.text}
              </p>
            )}
          </div>
        </div>

        {!narrow && (
          <aside className="battle__detail scroll">
            {selected ? (
              <Detail key={selected.room.id} entry={selected} onStart={(url) => navigate(url)} />
            ) : (
              <div className="card battle__hint">マップをえらぶと、ここに くわしい じょうほうと たいせんの せっていが でます。</div>
            )}
          </aside>
        )}
      </div>

      {narrow && selected && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={selected.room.name} onClick={() => setSelectedId(null)}>
          <div className="overlay__card overlay__card--sheet" onClick={(e) => e.stopPropagation()}>
            <Detail key={selected.room.id} entry={selected} onStart={(url) => navigate(url)} />
            <button className="btn" onClick={() => setSelectedId(null)}>
              とじる
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RoomCards({ entries, selectedId, onSelect }: { entries: MapEntry[]; selectedId: string | null; onSelect: (id: string) => void }) {
  if (entries.length === 0) return <p className="battle__empty">まだ ありません</p>;
  return (
    <ul className="cards" role="listbox" aria-label="マップ一覧">
      {entries.map(({ room }) => (
        <li key={room.id}>
          <button className={`cards__item${room.id === selectedId ? ' cards__item--on' : ''}`} role="option" aria-selected={room.id === selectedId} onClick={() => onSelect(room.id)}>
            <span className="cards__name">{room.name.replace('room_onetime_', '')}</span>
            <span className="cards__meta">
              {room.width}×{room.height} / {room.turns}ターン
              {room.id.startsWith('upload_') ? ` / コード ${room.id.replace('upload_', '')}` : ''}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Detail({ entry, onStart }: { entry: MapEntry; onStart: (url: string) => void }) {
  const { room, cpuId, vsId } = entry;
  const [mode, setMode] = useState<Mode>(cpuId ? 'cpu' : 'vs');
  const [me, setMe] = useState<Side>(room.cpu?.turn === 'cool' ? 'hot' : 'cool');
  const [level, setLevel] = useState<number>(DEFAULT_CPU_LEVEL);
  const [token, setToken] = useState('');
  const [detail, setDetail] = useState<RoomDetail | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchRoom(room.id).then((d) => !cancelled && setDetail(d));
    return () => {
      cancelled = true;
    };
  }, [room.id]);

  const effectiveId = mode === 'vs' ? (vsId ?? room.id) : (cpuId ?? room.id);
  const go = (kind: 'host' | 'watch') => {
    const t = normalizeToken(token);
    const q = new URLSearchParams({ room: effectiveId, token: t });
    if (kind === 'host' && mode === 'cpu') {
      q.set('me', me);
      q.set('level', String(level));
    }
    onStart(`/battle/${kind}?${q.toString()}`);
  };

  return (
    <div className="card detail">
      <h2 className="detail__name">{room.name.replace('room_onetime_', '')}</h2>
      <MapPreview cells={detail?.map?.cells ?? null} cool={detail?.map?.cool} hot={detail?.map?.hot} />
      <dl className="detail__info">
        <dt>おおきさ</dt>
        <dd>
          {room.width}×{room.height}
        </dd>
        <dt>ターン</dt>
        <dd>{room.turns}</dd>
        <dt>マップ</dt>
        <dd>{room.randomMap ? 'ランダム' : 'きまったマップ'}</dd>
      </dl>

      {cpuId && vsId && (
        <div className="seg" role="tablist" aria-label="たいせんの しゅるい">
          <button className="seg__btn" role="tab" aria-selected={mode === 'cpu'} onClick={() => setMode('cpu')}>
            CPUと たいせん
          </button>
          <button className="seg__btn" role="tab" aria-selected={mode === 'vs'} onClick={() => setMode('vs')}>
            ふたりで たいせん
          </button>
        </div>
      )}

      {mode === 'cpu' && (
        <div className="detail__form">
          <fieldset className="detail__sides">
            <legend>あなたの がわ</legend>
            {(['cool', 'hot'] as const).map((s) => (
              <label key={s} className={`side side--${s}${me === s ? ' side--on' : ''}`}>
                <input type="radio" name="me" checked={me === s} onChange={() => setMe(s)} />
                {s === 'cool' ? '🔵 COOL' : '🔴 HOT'}
              </label>
            ))}
          </fieldset>
          <label className="detail__field">
            CPUの つよさ
            <select className="select" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
              {CPU_LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {mode === 'vs' && <p className="detail__note">COOL と HOT、それぞれの プログラムを よみこんで たいせんします。さきに つながった ほうが COOL です。</p>}

      <label className="detail__field">
        あいことば (なくてもOK)
        <input className="input" value={token} onChange={(e) => setToken(e.target.value.replace(/[^\x21-\x7E]/g, ''))} placeholder="半角の英数字" />
      </label>

      <div className="detail__actions">
        <button className="btn btn--primary btn--big" onClick={() => go('host')}>
          ⚔️ たいせん
        </button>
        <button className="btn btn--big" onClick={() => go('watch')}>
          👀 みる
        </button>
      </div>
    </div>
  );
}
