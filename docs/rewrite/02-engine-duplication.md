# ゲーム規則の重複調査

## 結論
**ゲーム規則の実装は少なくとも3系統ある**ことを確認した。さらにセルの数値表現が一致しない。単一の `packages/engine` に集約する根拠は十分。

| 実装 | 場所 | 言語 | セル表現 |
|---|---|---|---|
| オンライン対戦 | `chaser/server.js` (`move_player`/`look`/`search`/`put_wall`/`game_result_check`) | JS (グローバル状態 `server_store` を直接変更し、同じ関数内で socket emit) | floor=0, block=2, item=3, cool=4, hot=5, 同マス重なり=45 |
| チュートリアル (ブラウザ) | `public/javascripts/tutorial_board.js` (`move_player`/`look`/`search`/`put_wall`/`cpu`/`stage_result` 等) | JS | 未精査 |
| Python 練習 (Pyodide) | `public/javascripts/python/lib/pyCHaser.local.py` (`class Game`: `process_walk`/`process_put`/`process_look`/`process_search`/`judge_winner`) | Python | **M_FLOOR=0, M_CHARA=1, M_BLOCK=2, M_ITEM=3** (サーバーと別) |

加えて、ランダムマップ生成が `map_random_gen.js` / `pyCHaser.local.py` (`generate_random_map_data`) / `server.js` (`create_map`) に存在する。

## server.js から読み取れた規則 (engine の仕様化の出発点)
- 移動: 範囲外へは動かず、ターンのみ消費。item(3) を踏むと score+1 し、**元いた側のマスがブロック(2)に変わる**。相手のマスに入ると 45(重なり)。
- 勝敗 (`game_result_check`, 優先順): ターン0でスコア比較 / 双方が自分のマスに居ない→引き分け(アタック) / 自分が居ない側が負け(ブロック衝突 or アタック) / 四方が壁で閉じ込め→負け、双方なら引き分け。
- 範囲外は壁(2)として扱う。
- 時間切れ: 手番側の負け。

## 未確認 (engine 着手前に必ずやる)
1. `tutorial_board.js` と `pyCHaser.local.py` が server.js と**同一の勝敗・アイテム規則か**。差があれば、どれを正とするか決める (原則: オンライン対戦の server.js を正とし、差は「意図した仕様」か「バグ」かをユーザーに確認)。
2. `look`/`search`/`put_wall` の返り値のコード体系 (Python 側は変換層を持つ可能性)。
3. 既存テスト (`board_scan.test.js` ほか) がどこまで規則を固定しているか。

## 方針
1. `server.js` の規則を、状態を引数/戻り値で受け渡す純粋関数として `packages/engine` に抽出する。
2. 旧3系統に同じシナリオを流し、結果を比較する「差分テスト」を先に書く。
3. 差を解消してから、tutorial / Python ブリッジを engine 呼び出しに置き換える (Python は Pyodide から JS の engine を呼ぶ薄い橋渡しにする)。
