// CHaser のゲームのルール (子ども向け)。ルールのページ (/rules) と、「作る」のダイアログで同じものを出す。
// ルールは packages/engine (rules.ts) に合わせる。ブロックの名前は blockly/blocks.ts と i18n/blockly.ts、
// Python の書き方は blockly/generators-py.ts に合わせる。
// リーグのことは書かない (Blockly CHaser はリーグがなくても動く。リーグだけのきまりは、リーグの「あそびかた」に書く)。
// 設定やマップで変わる数字 (ターン数など) は書かない。

import { t } from '../i18n';
import './RulesContent.css';

export function RulesContent() {
  // 自分の番にすること。1 行目は、毎回の最初にすること
  const actions = [
    { block: t('「自分のターンを待つ」'), py: 'player.get_ready()', what: t('自分の番が来るまで待つ。来たら、まわりの 9 マスがわかる') },
    { block: t('「〇 方向に移動する」'), py: 'player.walk(Up)', what: t('上・下・左・右に、1 マス進む') },
    { block: t('「〇 方向に近隣探査する」'), py: 'player.look(Up)', what: t('その方向の、すぐ先の 9 マス (3×3) がわかる') },
    { block: t('「〇 方向に遠方探査する」'), py: 'player.search(Up)', what: t('その方向に、まっすぐ 9 マス先までわかる') },
    { block: t('「〇 方向にブロックを置く」'), py: 'player.put(Up)', what: t('となりのマスに、ブロックを置く') },
  ];

  return (
    <div className="rules">
      <section>
        <h2 className="rules__h2">{t('マップとプレイヤー')}</h2>
        <ul>
          <li>{t('マップには、ブロック (通れない) とアイテムがちらばっています。')}</li>
          <li>{t('プレイヤーは COOL と HOT の 2 人です。')}</li>
          <li>{t('COOL から先に、1 回ずつ交代で動きます。決まった回数だけ動いたら、試合は終わりです。')}</li>
        </ul>
      </section>

      <section>
        <h2 className="rules__h2">{t('自分の番にすること')}</h2>
        <p>{t('自分の番が来たら、まず、まわりの 9 マス (自分のいるマスと、そのまわり) がわかります。そのあと、次のどれか 1 つをします。')}</p>
        <div className="rules__table-wrap">
          <table className="rules__table">
            <thead>
              <tr>
                <th scope="col">{t('ブロック')}</th>
                <th scope="col">Python</th>
                <th scope="col">{t('どうなる')}</th>
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => (
                <tr key={a.py}>
                  <td>{a.block}</td>
                  <td>
                    <code>{a.py}</code>
                  </td>
                  <td>{a.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>{t('方向は、上・下・左・右から選びます (Python では Up・Down・Left・Right)。')}</p>
        <p>{t('探査をした番は、動けません。見るか、動くか、どちらにするかが作戦です。')}</p>
      </section>

      <section>
        <h2 className="rules__h2">{t('アイテム')}</h2>
        <ul>
          <li>{t('アイテムのあるマスに移動すると、アイテムを 1 つ取れます。')}</li>
          <li>
            <strong>{t('アイテムを取ると、さっきまでいたマスがブロックになります。')}</strong>
            {t('取りすぎると、自分のまわりがブロックだらけになるので、気をつけてね。')}
          </li>
        </ul>
      </section>

      <section>
        <h2 className="rules__h2">{t('勝ち・負け')}</h2>
        <p>{t('すぐに勝ちになるのは、こんなとき:')}</p>
        <ul>
          <li>{t('相手のいるマスに、ブロックを置いた (相手がうまる)')}</li>
          <li>{t('相手の上下左右が、ぜんぶブロックになった (相手がとじこめられる)')}</li>
        </ul>
        <p>{t('すぐに負けになるのは、こんなとき:')}</p>
        <ul>
          <li>{t('ブロックのあるマスに移動した')}</li>
          <li>{t('マップの外に移動した')}</li>
          <li>{t('自分の上下左右が、ぜんぶブロックになった (自分で置いたブロックや、アイテムを取ってできたブロックでも)')}</li>
        </ul>
        <p>{t('すぐに勝ち負けが決まらないまま最後まで行ったら、アイテムを多く取ったほうの勝ち。同じ数なら、引き分けです。')}</p>
        <p className="rules__note">{t('マップの外は、ブロックと同じに見えます。')}</p>
      </section>
    </div>
  );
}
