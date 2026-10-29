import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useNarrow } from '../../hooks/useNarrow';
import { MapPreview } from '../../components/MapPreview';
import { PixelIcon } from '../../components/PixelIcon';
import { fetchRoom, fetchRooms, uploadMap, type RoomDetail, type RoomSummary } from '../../lib/api';
import { CPU_LEVELS, DEFAULT_CPU_LEVEL, groupRooms, normalizeToken, type MapEntry } from '../../lib/rooms';
import './battle.css';
import { t, tf } from '../../i18n';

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
      setError(e instanceof Error ? e.message : t("ルーム一覧を取得できませんでした"));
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
    if (!file.name.toLowerCase().endsWith('.json')) return setUploadMsg({ text: t(".json ファイルを選んでください"), bad: true });
    if (file.size > MAX_UPLOAD_BYTES) return setUploadMsg({ text: t("50 KB 以下のファイルにしてください"), bad: true });
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      return setUploadMsg({ text: t("JSON の読み込みに失敗しました"), bad: true });
    }
    setUploadMsg({ text: t("アップロード中…"), bad: false });
    const res = await uploadMap(json);
    if (res.ok) {
      setUploadMsg({ text: tf('アップロードしました。ルームコード: {code}', { code: res.shortCode }), bad: false });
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
    else setUploadMsg({ text: tf('ルームコード {code} は見つかりません', { code }), bad: true });
  };

  return (
    <div className="page battle">
      <header className="page__head battle__head">
        <h1 className="page-title">{t("戦う")}</h1>
        <button className="btn" onClick={() => void reload()}>
          {t("更新")}
        </button>
      </header>

      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      {rooms === null && !error && <p>{t("読み込み中…")}</p>}

      <div className="page__split battle__layout">
        <div className="battle__list scroll">
          <h2 className="battle__h2">{t("マップを選ぶ")}</h2>
          <RoomCards entries={grouped.presets} selectedId={selectedId} onSelect={setSelectedId} />

          <h2 className="battle__h2">{t("自分のマップ")}</h2>
          {grouped.uploads.length > 0 && <RoomCards entries={grouped.uploads} selectedId={selectedId} onSelect={setSelectedId} />}
          <div className="card battle__upload">
            <div className="battle__row">
              <label className="battle__label" htmlFor="room-code">
                {t("ルームコードで入る")}
              </label>
              <input
                id="room-code"
                className="input input--code"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/[^0-9a-zA-Z]/g, ''))}
                placeholder={t("例: A7F3C1")}
                onKeyDown={(e) => e.key === 'Enter' && joinByCode()}
              />
              <button className="btn" onClick={joinByCode}>
                {t("入る")}
              </button>
            </div>
            <div className="battle__row">
              <Link className="btn" to="/maps">
                {t("マップを作る")}
              </Link>
              <label className="btn">
                {t("マップをアップロード")}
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
              <div className="card battle__hint">{t("マップを選ぶと、ここに詳しい情報と対戦の設定が出ます。")}</div>
            )}
          </aside>
        )}
      </div>

      {narrow && selected && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={selected.room.name} onClick={() => setSelectedId(null)}>
          <div className="overlay__card overlay__card--sheet" onClick={(e) => e.stopPropagation()}>
            <Detail key={selected.room.id} entry={selected} onStart={(url) => navigate(url)} />
            <button className="btn" onClick={() => setSelectedId(null)}>
              {t("閉じる")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RoomCards({ entries, selectedId, onSelect }: { entries: MapEntry[]; selectedId: string | null; onSelect: (id: string) => void }) {
  if (entries.length === 0) return <p className="battle__empty">{t("まだありません")}</p>;
  return (
    <ul className="cards" role="listbox" aria-label={t("マップ一覧")}>
      {entries.map(({ room }) => (
        <li key={room.id}>
          <button className={`cards__item${room.id === selectedId ? ' cards__item--on' : ''}`} role="option" aria-selected={room.id === selectedId} onClick={() => onSelect(room.id)}>
            <span className="cards__name">{room.name.replace('room_onetime_', '')}</span>
            <span className="cards__meta">
              {room.width}×{room.height} / {tf('{n}ターン', { n: room.turns })}
              {room.id.startsWith('upload_') ? tf(' / コード {code}', { code: room.id.replace('upload_', '') }) : ''}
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
      {/* マップの見本は、暗い枠の真ん中に置く */}
      <div className="detail__mapbox">
        <MapPreview cells={detail?.map?.cells ?? null} cool={detail?.map?.cool} hot={detail?.map?.hot} />
      </div>
      <dl className="detail__info">
        <div>
          <dt>{t("大きさ")}</dt>
          <dd>
            {room.width}×{room.height}
          </dd>
        </div>
        <div>
          <dt>ターン</dt>
          <dd>{room.turns}</dd>
        </div>
        <div>
          <dt>マップ</dt>
          <dd>{room.randomMap ? 'ランダム' : t("決まったマップ")}</dd>
        </div>
      </dl>

      {cpuId && vsId && (
        <div className="seg" role="tablist" aria-label={t("対戦の種類")}>
          <button className="seg__btn" role="tab" aria-selected={mode === 'cpu'} onClick={() => setMode('cpu')}>
            {t("CPUと対戦")}
          </button>
          <button className="seg__btn" role="tab" aria-selected={mode === 'vs'} onClick={() => setMode('vs')}>
            {t("ふたりで対戦")}
          </button>
        </div>
      )}

      {mode === 'cpu' && (
        <div className="detail__form">
          <fieldset className="detail__sides">
            <legend>{t("あなたの側")}</legend>
            {(['cool', 'hot'] as const).map((s) => (
              <label key={s} className={`side side--${s}${me === s ? ' side--on' : ''}`}>
                <input type="radio" name="me" checked={me === s} onChange={() => setMe(s)} />
                <img className="px side__img" src={`/images/tiles/${s}.svg`} alt="" />
                {s === 'cool' ? 'COOL' : 'HOT'}
              </label>
            ))}
          </fieldset>
          <label className="detail__field">
            {t("CPUの強さ")}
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
      {mode === 'vs' && <p className="detail__note">{t("この端末で、COOL と HOT のプログラムを読み込んで対戦します。先につながったほうが COOL です。")}</p>}
      {mode === 'vs' && <p className="detail__note">{t("べつの端末どうしで対戦するときは、2 人とも「作る」の画面で、このマップと同じ合言葉を選んで実行します。")}</p>}

      <label className="detail__field">
        {t("合言葉（なくてもOK）")}
        <input className="input" value={token} onChange={(e) => setToken(e.target.value.replace(/[^\x21-\x7E]/g, ''))} placeholder={t("半角の英数字")} />
      </label>

      <div className="detail__actions">
        <button className="btn btn--primary btn--big" onClick={() => go('host')}>
          <PixelIcon name="battle" size={20} />
          {t("対戦")}
        </button>
        <button className="btn btn--big" onClick={() => go('watch')}>
          {t("観る")}
        </button>
      </div>
    </div>
  );
}
