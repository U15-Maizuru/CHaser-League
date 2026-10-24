import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { goalText, instantiateStage, type StageDef } from '@blockly-chaser/tutorial';
import { MapPreview } from '../../components/MapPreview';
import { clearedCount, isCleared, readMode, writeMode, type TutorialMode } from '../../lib/progress';
import { STAGES, STAGE_GROUPS } from '../../tutorial/data';
import './learn.css';

export function StageMap() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<TutorialMode>(() => readMode());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = STAGES.find((s) => s.id === selectedId) ?? null;
  const cleared = clearedCount(
    mode,
    STAGES.map((s) => s.id),
  );

  const change = (m: TutorialMode) => {
    setMode(m);
    writeMode(m);
  };

  return (
    <div className="learn">
      <header className="learn__head">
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
            <span style={{ width: `${(cleared / STAGES.length) * 100}%` }} />
          </span>
          <b>
            {cleared} / {STAGES.length}
          </b>
        </div>
      </header>

      <div className="learn__layout">
        <div className="learn__groups">
          {STAGE_GROUPS.map((g) => (
            <section key={g.title} className="group">
              <h2 className="group__title">{g.title}</h2>
              <ul className="group__row">
                {g.stages.map((s) => {
                  const done = isCleared(s.id, mode);
                  return (
                    <li key={s.id}>
                      <button
                        className={`stage${selectedId === s.id ? ' stage--on' : ''}${done ? ' stage--done' : ''}`}
                        aria-pressed={selectedId === s.id}
                        onClick={() => setSelectedId(s.id)}
                        onDoubleClick={() => navigate(`/learn/${s.id}`)}
                      >
                        <span className="stage__top">
                          {s.level > 0 && <span className="stage__level">Level {s.level}</span>}
                          <span className={done ? 'stage__mark stage__mark--done' : 'stage__mark'} aria-label={done ? 'クリアずみ' : 'まだ'}>
                            {done ? '✓' : ''}
                          </span>
                        </span>
                        <span className="stage__name">{s.name}</span>
                        <span className="stage__info">{s.info}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        <aside className="learn__detail">
          {selected ? <Detail stage={selected} /> : <div className="card learn__hint">ステージを えらぶと、クリアの じょうけんが でます。<br />ダブルタップでも はじめられます。</div>}
        </aside>
      </div>
    </div>
  );
}

function Detail({ stage }: { stage: StageDef }) {
  // 配置が変わるステージは、見本として1つ作って見せる
  const preview = useMemo(() => instantiateStage(stage), [stage]);
  const cells = preview.grid;
  const hot = preview.players.hot.fell ? null : preview.players.hot;
  return (
    <div className="card detail">
      <h2 className="detail__name">{stage.name}</h2>
      <p className="detail__info">{stage.info}</p>
      <MapPreview cells={cells} cool={preview.players.cool} hot={hot} />
      {stage.variant && <p className="detail__note">あそぶたびに ハートや ブロックの いちが かわります</p>}
      <ul className="detail__goals" aria-label="クリアの じょうけん">
        {goalText(stage).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <Link className="btn btn--primary btn--big" to={`/learn/${stage.id}`}>
        ▶ はじめる
      </Link>
    </div>
  );
}
