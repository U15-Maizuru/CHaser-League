import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { goalText, instantiateStage, type StageDef } from '@blockly-chaser/tutorial';
import { MapPreview } from '../../components/MapPreview';
import { useNarrow } from '../../hooks/useNarrow';
import { isCleared, readMode, writeMode, type TutorialMode } from '../../lib/progress';
import { STAGES, STAGE_GROUPS, STAGE_ORDER } from '../../tutorial/data';
import './learn.css';

/** サムネイル用の盤面。配置が変わるステージも、いつも同じ見た目になるよう乱数を固定する */
function thumbnail(stage: StageDef) {
  let seed = 7;
  const rng = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const s = instantiateStage(stage, rng);
  return { cells: s.grid, cool: s.players.cool, hot: s.players.hot.fell ? null : s.players.hot };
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
        <h1 className="page-title">まなぶ</h1>
        <div className="seg" role="tablist" aria-label="とくほうほう">
          <button className="seg__btn" role="tab" aria-selected={mode === 'blocks'} onClick={() => change('blocks')}>
            ブロックで とく
          </button>
          <button className="seg__btn" role="tab" aria-selected={mode === 'python'} onClick={() => change('python')} disabled title="じゅんびちゅう">
            Pythonで とく（じゅんびちゅう）
          </button>
        </div>
        <div className="learn__progress" role="status" aria-label="クリアした かず">
          <span className="learn__bar">
            <span style={{ width: `${(done.size / STAGES.length) * 100}%` }} />
          </span>
          <b>
            {done.size} / {STAGES.length}
          </b>
        </div>
      </header>

      {next ? (
        <div className="resume card">
          <div className="resume__text">
            <span className="resume__label">{done.size === 0 ? 'はじめよう' : 'つづきから'}</span>
            <strong>{next.name}</strong>
            <span className="resume__info">{next.info}</span>
          </div>
          <Link className="btn btn--primary btn--big" to={`/learn/${next.id}`}>
            ▶ {done.size === 0 ? 'はじめる' : 'つづける'}
          </Link>
        </div>
      ) : (
        <div className="resume resume--all card" role="status">
          🎉 ぜんぶの ステージを クリアしました！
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
            {selected ? <Detail stage={selected} cleared={done.has(selected.id)} /> : <div className="card learn__hint">ステージを えらぶと、クリアの じょうけんが でます。<br />ダブルクリックでも はじめられます。</div>}
          </aside>
        )}
      </div>

      {narrow && selected && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={selected.name} onClick={() => setSelectedId(null)}>
          <div className="overlay__card overlay__card--sheet" onClick={(e) => e.stopPropagation()}>
            <Detail stage={selected} cleared={done.has(selected.id)} />
            <button className="btn" onClick={() => setSelectedId(null)}>
              とじる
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
  const thumb = useMemo(() => thumbnail(stage), [stage]);
  return (
    <button
      className={`stage${selected ? ' stage--on' : ''}${cleared ? ' stage--done' : ''}${isNext ? ' stage--next' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
      onDoubleClick={onStart}
    >
      <span className="stage__thumb" aria-hidden="true">
        <MapPreview cells={thumb.cells} cool={thumb.cool} hot={thumb.hot} />
      </span>
      <span className="stage__body">
        <span className="stage__top">
          <span className="stage__name">{stage.name}</span>
          {cleared ? (
            <span className="stage__mark stage__mark--done" aria-label="クリアずみ">
              ✓
            </span>
          ) : isNext ? (
            <span className="stage__badge">つぎ</span>
          ) : null}
        </span>
        <span className="stage__info">{stage.info}</span>
        <span className="stage__goal">
          {stage.mode === 'gethart' ? `🌻 ${stage.goalItems}こ` : '🧱 HOTに ブロック'}
          {stage.blockLimit < 999 && ` ・ ブロック ${stage.blockLimit}こ いか`}
        </span>
      </span>
    </button>
  );
}

function Detail({ stage, cleared }: { stage: StageDef; cleared: boolean }) {
  // 配置が変わるステージは、見本として1つ作って見せる
  const preview = useMemo(() => instantiateStage(stage), [stage]);
  const hot = preview.players.hot.fell ? null : preview.players.hot;
  return (
    <div className="card detail">
      <h2 className="detail__name">
        {stage.name} {cleared && <span className="stage__mark stage__mark--done">✓</span>}
      </h2>
      <p className="detail__info">{stage.info}</p>
      <MapPreview cells={preview.grid} cool={preview.players.cool} hot={hot} />
      {stage.variant && <p className="detail__note">あそぶたびに ハートや ブロックの いちが かわります</p>}
      <ul className="detail__goals" aria-label="クリアの じょうけん">
        {goalText(stage).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <Link className="btn btn--primary btn--big" to={`/learn/${stage.id}`}>
        ▶ {cleared ? 'もういちど' : 'はじめる'}
      </Link>
    </div>
  );
}
