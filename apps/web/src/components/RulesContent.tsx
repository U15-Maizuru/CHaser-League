// CHaser のゲームのルール (子ども向け)。ルールのページ (/rules) と、「作る」のダイアログで同じものを出す。
// ルールは packages/engine (rules.ts) に合わせる。ブロックの名前は blockly/blocks.ts と i18n/blockly.ts、
// Python の書き方は blockly/generators-py.ts に合わせる。
// リーグのことは書かない (Blockly CHaser はリーグがなくても動く。リーグだけのきまりは、リーグの「あそびかた」に書く)。
// 設定やマップで変わる数字 (ターン数など) は書かない。
//
// 見せ方: 番号つきのカードに分け、決まりごとに小さなマップの図を添える。図は見るためのもので、文だけでもルールがわかるようにする。

import type { ReactNode } from 'react';
import { t } from '../i18n';
import './RulesContent.css';

type Kind = 'cool' | 'hot' | 'block' | 'item';
/** 図に置くもの [種類, 横, 縦] */
type Piece = [Kind, number, number];
/** 図の印 [横, 縦, 幅, 高さ, 色]。色は ok (よい・わかる)・bad (だめ)・look (わかる場所) */
type Mark = [number, number, number, number, 'look' | 'ok' | 'bad'];

/** 小さなマップの図 (n×n マス)。outside を付けた列は、マップの外 (しま模様) */
function Fig({ n, cell = 24, pieces = [], marks = [], outsideCols = [] }: { n: number; cell?: number; pieces?: Piece[]; marks?: Mark[]; outsideCols?: number[] }) {
  return (
    <div className="rules-fig" style={{ width: n * cell, height: n * cell, backgroundSize: `${cell}px ${cell}px` }} aria-hidden="true">
      {outsideCols.map((x) => (
        <span key={`o${x}`} className="rules-fig__out" style={{ left: x * cell, top: 0, width: cell, height: n * cell }} />
      ))}
      {pieces.map(([k, x, y]) => (
        <img key={`${k}${x}-${y}`} className="px rules-fig__piece" src={`/images/tiles/${k}.svg`} alt="" style={{ left: x * cell, top: y * cell, width: cell, height: cell }} />
      ))}
      {marks.map(([x, y, w, h, kind]) => (
        <span key={`m${x}-${y}-${w}-${h}`} className={`rules-fig__mark rules-fig__mark--${kind}`} style={{ left: x * cell, top: y * cell, width: w * cell, height: h * cell }} />
      ))}
    </div>
  );
}

function Card({ n, title, wide, children }: { n: number; title: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`rules-card${wide ? ' rules-card--wide' : ''}`}>
      <h2 className="rules-card__title">
        <span className="rules-card__num" aria-hidden="true">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

const S = 14; // 動きの図の 1 マス

export function RulesContent() {
  // 自分の番にすること。1 行目は、毎回の最初にすること。図は、どこがわかるか・どこが変わるか
  const actions: { block: string; py: string; what: string; fig: ReactNode }[] = [
    { block: t('「自分のターンを待つ」'), py: 'player.get_ready()', what: t('自分の番が来るまで待つ。来たら、まわりの 9 マスがわかる'), fig: <Fig n={5} cell={S} pieces={[['cool', 2, 2]]} marks={[[1, 1, 3, 3, 'look']]} /> },
    { block: t('「〇 方向に移動する」'), py: 'player.walk(Up)', what: t('上・下・左・右に、1 マス進む'), fig: <Fig n={5} cell={S} pieces={[['cool', 2, 2]]} marks={[[2, 1, 1, 1, 'ok']]} /> },
    { block: t('「〇 方向に近隣探査する」'), py: 'player.look(Up)', what: t('その方向の、すぐ先の 9 マス (3×3) がわかる'), fig: <Fig n={5} cell={S} pieces={[['cool', 2, 3]]} marks={[[1, 0, 3, 3, 'look']]} /> },
    { block: t('「〇 方向に遠方探査する」'), py: 'player.search(Up)', what: t('その方向に、まっすぐ 9 マス先までわかる'), fig: <Fig n={5} cell={S} pieces={[['cool', 2, 4]]} marks={[[2, 0, 1, 4, 'look']]} /> },
    { block: t('「〇 方向にブロックを置く」'), py: 'player.put(Up)', what: t('となりのマスに、ブロックを置く'), fig: <Fig n={5} cell={S} pieces={[['cool', 2, 2], ['block', 2, 1]]} marks={[[2, 1, 1, 1, 'ok']]} /> },
  ];

  return (
    <div className="rules">
      <Card n={1} title={t('マップとプレイヤー')}>
        <div className="rules-card__row">
          <Fig n={5} cell={26} pieces={[['cool', 0, 4], ['hot', 4, 0], ['block', 2, 2], ['block', 1, 1], ['block', 3, 3], ['item', 3, 1], ['item', 1, 3], ['item', 0, 1]]} />
          <ul>
            <li>{t('マップには、ブロック (通れない) とアイテムがちらばっています。')}</li>
            <li>{t('プレイヤーは COOL と HOT の 2 人です。')}</li>
            <li>{t('COOL から先に、1 回ずつ交代で動きます。決まった回数だけ動いたら、試合は終わりです。')}</li>
          </ul>
        </div>
      </Card>

      <Card n={2} title={t('アイテム')}>
        <div className="rules-card__row rules-card__row--center">
          <Fig n={3} cell={30} pieces={[['cool', 0, 1], ['item', 1, 1]]} />
          <span className="rules-arrow" aria-hidden="true">
            →
          </span>
          <Fig n={3} cell={30} pieces={[['block', 0, 1], ['cool', 1, 1]]} marks={[[0, 1, 1, 1, 'bad']]} />
        </div>
        <ul>
          <li>{t('アイテムのあるマスに移動すると、アイテムを 1 つ取れます。')}</li>
          <li>
            <strong>{t('アイテムを取ると、さっきまでいたマスがブロックになります。')}</strong>
            {t('取りすぎると、自分のまわりがブロックだらけになるので、気をつけてね。')}
          </li>
        </ul>
      </Card>

      <Card n={3} title={t('自分の番にすること')} wide>
        <p>{t('自分の番が来たら、まず、まわりの 9 マス (自分のいるマスと、そのまわり) がわかります。そのあと、次のどれか 1 つをします。')}</p>
        <ul className="rules-acts">
          {actions.map((a) => (
            <li key={a.py} className="rules-act">
              {a.fig}
              <span className="rules-act__text">
                <span className="rules-act__block">{a.block}</span>
                <code className="rules-act__py">{a.py}</code>
                <span className="rules-act__what">{a.what}</span>
              </span>
            </li>
          ))}
        </ul>
        <p>{t('方向は、上・下・左・右から選びます (Python では Up・Down・Left・Right)。')}</p>
        <p>
          <strong>{t('探査をした番は、動けません。見るか、動くか、どちらにするかが作戦です。')}</strong>
        </p>
      </Card>

      <Card n={4} title={t('すぐに勝ちになるとき')}>
        <ul className="rules-cases">
          <li>
            <Fig n={3} cell={26} pieces={[['hot', 1, 1]]} marks={[[1, 1, 1, 1, 'ok']]} />
            <span>{t('相手のいるマスに、ブロックを置いた (相手がうまる)')}</span>
          </li>
          <li>
            <Fig n={3} cell={26} pieces={[['hot', 1, 1], ['block', 1, 0], ['block', 0, 1], ['block', 2, 1], ['block', 1, 2]]} />
            <span>{t('相手の上下左右が、ぜんぶブロックになった (相手がとじこめられる)')}</span>
          </li>
        </ul>
      </Card>

      <Card n={5} title={t('すぐに負けになるとき')}>
        <ul className="rules-cases">
          <li>
            <Fig n={3} cell={26} pieces={[['cool', 0, 1], ['block', 1, 1]]} marks={[[1, 1, 1, 1, 'bad']]} />
            <span>{t('ブロックのあるマスに移動した')}</span>
          </li>
          <li>
            <Fig n={3} cell={26} pieces={[['cool', 1, 1]]} marks={[[0, 1, 1, 1, 'bad']]} outsideCols={[0]} />
            <span>{t('マップの外に移動した')}</span>
          </li>
          <li>
            <Fig n={3} cell={26} pieces={[['cool', 1, 1], ['block', 1, 0], ['block', 0, 1], ['block', 2, 1], ['block', 1, 2]]} />
            <span>{t('自分の上下左右が、ぜんぶブロックになった (自分で置いたブロックや、アイテムを取ってできたブロックでも)')}</span>
          </li>
        </ul>
      </Card>

      <section className="rules-last">
        <h2 className="rules-last__title">{t('最後まで行ったら')}</h2>
        <p>{t('すぐに勝ち負けが決まらないまま最後まで行ったら、アイテムを多く取ったほうの勝ち。同じ数なら、引き分けです。')}</p>
        <p className="rules-last__note">{t('マップの外は、ブロックと同じに見えます。')}</p>
      </section>
    </div>
  );
}
