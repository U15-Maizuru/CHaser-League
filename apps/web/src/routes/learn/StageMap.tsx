import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { goalText, instantiateStage, spawnCandidates, type StageDef } from '@blockly-chaser/tutorial';
import { MapPreview } from '../../components/MapPreview';
import { PixelIcon } from '../../components/PixelIcon';
import { useNarrow } from '../../hooks/useNarrow';
import { isCleared, readMode, writeMode, type TutorialMode } from '../../lib/progress';
import { STAGES, STAGE_GROUPS, STAGE_ORDER } from '../../tutorial/data';
import './learn.css';
import { t, tf } from '../../i18n';

/**
 * 一覧と詳細で見せるマップ。配置が変わるステージは、1つの見本ではなく
 * 「出るかもしれない場所」を全部 ? で見せる (見本の分は消す)。
 */
function stagePreview(stage: StageDef) {
  const preview = instantiateStage(stage, () => 0);
  const hot = preview.players.hot.fell ? null : preview.players.hot;
  const cells = stage.variant
    ? preview.grid.map((r, y) => r.map((v, x) => (stage.cells[y]?.[x] === v ? v : (stage.cells[y]?.[x] ?? 0))))
    : preview.grid;
  return {
    cells,
    cool: stage.spon.cool?.length ? null : preview.players.cool,
    hot: stage.spon.hot?.length ? null : hot,
    ghosts: spawnCandidates(stage),
  };
}

export function StageMap() {
  const navigate = useNavigate();
  const narrow = useNarrow();
  const [mode, setMode] = useState<TutorialMode>(() => readMode());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = STAGES.find((s) => s.id === selectedId) ?? null;

  const done = useMemo(() => new Set(STAGES.filter((s) => isCleared(s.id, mode)).map((s) => s.id)), [mode]);
  // 並んだ順で、まだクリアしていない最初のステージ
  const next = STAGE_ORDER.find((s) => !done.has(s.id)) ?? null;

  const change = (m: TutorialMode) => {
    setMode(m);
    writeMode(m);
  };

  return (
    <div className="page learn">
      <header className="page__head learn__head">
        <h1 className="page-title">{t("学ぶ")}</h1>
        <div className="seg" role="tablist" aria-label={t("解く方法")}>
          <button className="seg__btn" role="tab" aria-selected={mode === 'blocks'} onClick={() => change('blocks')}>
            {t("ブロックで解く")}
          </button>
          <button className="seg__btn" role="tab" aria-selected={mode === 'python'} onClick={() => change('python')}>
            {t("Pythonで解く")}
          </button>
        </div>
        <Link className="btn" to="/rules">
          <PixelIcon name="rules" size={20} />
          {t('ルール')}
        </Link>
        <div className="learn__progress" role="status" aria-label={t("クリアした数")}>
          <span className="learn__progress-label" aria-hidden="true">
            {t("クリアした数")}
          </span>
          <span className="learn__bar">
            <span style={{ width: `${(done.size / STAGES.length) * 100}%` }} />
          </span>
          <b>
            {done.size} / {STAGES.length}
          </b>
        </div>
      </header>

      {next ? (
        <div className="resume">
          <img className="px resume__img" src="/images/tiles/cool.svg" alt="" />
          <div className="resume__text">
            <span className="resume__label">{done.size === 0 ? t("始めよう") : t("続きから")}</span>
            <strong className="resume__name">{next.name}</strong>
            <span className="resume__info">{t(next.info)}</span>
          </div>
          <Link className="btn btn--primary btn--big" to={`/learn/${next.id}`}>
            <PixelIcon name="play" size={18} />
            {done.size === 0 ? t("始める") : t("続ける")}
          </Link>
        </div>
      ) : (
        <div className="resume resume--all" role="status">
          {t("🎉 全部のステージをクリアしました！")}
        </div>
      )}

      <div className="page__split learn__layout">
        <div className="learn__groups scroll">
          {STAGE_GROUPS.map((g) => {
            const cleared = g.stages.filter((s) => done.has(s.id)).length;
            return (
              <section key={g.title} className="group" aria-label={g.title}>
                <h2 className="group__title">
                  {g.title}
                  <span className={`group__count${cleared === g.stages.length ? ' group__count--all' : ''}`}>
                    {cleared} / {g.stages.length}
                  </span>
                </h2>
                <ul className="group__row">
                  {g.stages.map((s) => (
                    <li key={s.id}>
                      <StageCard stage={s} cleared={done.has(s.id)} isNext={next?.id === s.id} selected={selectedId === s.id} onSelect={() => setSelectedId(s.id)} onStart={() => navigate(`/learn/${s.id}`)} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>

        {!narrow && (
          <aside className="learn__detail scroll">
            {selected ? <Detail stage={selected} cleared={done.has(selected.id)} /> : <div className="card learn__hint">{t("ステージを選ぶと、クリアの条件が出ます。")}<br />{t("ダブルクリックでも始められます。")}</div>}
          </aside>
        )}
      </div>

      {narrow && selected && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={selected.name} onClick={() => setSelectedId(null)}>
          <div className="overlay__card overlay__card--sheet" onClick={(e) => e.stopPropagation()}>
            <Detail stage={selected} cleared={done.has(selected.id)} />
            <button className="btn" onClick={() => setSelectedId(null)}>
              {t("閉じる")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface CardProps {
  stage: StageDef;
  cleared: boolean;
  isNext: boolean;
  selected: boolean;
  onSelect(): void;
  onStart(): void;
}

function StageCard({ stage, cleared, isNext, selected, onSelect, onStart }: CardProps) {
  const thumb = useMemo(() => stagePreview(stage), [stage]);
  return (
    <button
      className={`stage${selected ? ' stage--on' : ''}${cleared ? ' stage--done' : ''}${isNext ? ' stage--next' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
      onDoubleClick={onStart}
    >
      <span className="stage__thumb" aria-hidden="true">
        {/* 切り抜きの形に関わらず、決まった大きさの枠に収める (カードの高さをそろえる) */}
        <span className="stage__map">
          <MapPreview cells={thumb.cells} cool={thumb.cool} hot={thumb.hot} ghosts={thumb.ghosts} crop={1} cropRatio={1} />
        </span>
        {/* ランダムの印は、名前や説明の幅に影響しないよう、マップの下に置く。ランダムでなくても場所は空けておく */}
        <span className="stage__badgeslot">
          {stage.variant && (
            <span className="randombadge" title={t("遊ぶたびに場所が変わります")}>
              🎲 {t("ランダム")}
            </span>
          )}
        </span>
      </span>
      <span className="stage__body">
        <span className="stage__top">
          <span className="stage__name">{stage.name}</span>
          {cleared ? (
            <span className="stage__mark stage__mark--done" aria-label={t("クリア済み")}>
              {t('クリア')}
            </span>
          ) : isNext ? (
            <span className="stage__badge">{t("次")}</span>
          ) : null}
        </span>
        <span className="stage__info">{t(stage.info)}</span>
        <span className="stage__goal">
          {/* アイテム数 (目標) と ブロック数 (上限) は、1行ずつ */}
          <span className="stage__goalline">{stage.mode === 'gethart' ? tf('🌻 アイテム {n}こ', { n: stage.goalItems }) : t("🧱 HOTにブロック")}</span>
          {stage.blockLimit < 999 && <span className="stage__goalline">{tf('🧩 ブロック {n}こ以下', { n: stage.blockLimit })}</span>}
        </span>
      </span>
    </button>
  );
}

function Detail({ stage, cleared }: { stage: StageDef; cleared: boolean }) {
  const preview = useMemo(() => stagePreview(stage), [stage]);
  return (
    <div className="card detail">
      <h2 className="detail__name">
        {stage.name}
        {cleared && (
          <span className="stage__mark stage__mark--done" aria-label={t("クリア済み")}>
            {t('クリア')}
          </span>
        )}
      </h2>
      <p className="detail__lead">{t(stage.info)}</p>
      <div className="detail__row">
        <div className="detail__map">
          <MapPreview cells={preview.cells} cool={preview.cool} hot={preview.hot} ghosts={preview.ghosts} />
        </div>
        <div className="detail__goalbox">
          <span className="detail__goalhead">{t("クリアの条件")}</span>
          <ul className="detail__goals" aria-label={t("クリアの条件")}>
            {goalText(stage, tf).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>
      {stage.variant && (
        <p className="detail__note detail__note--random">
          <span className="randombadge">🎲 {t("ランダム")}</span> {t("? のどれかに出ます。遊ぶたびに場所が変わるので、どこに出ても動くプログラムを考えよう。")}
        </p>
      )}
      <Link className="btn btn--primary btn--big" to={`/learn/${stage.id}`}>
        <PixelIcon name="play" size={18} />
        {cleared ? t("もう一度") : t("始める")}
      </Link>
    </div>
  );
}
