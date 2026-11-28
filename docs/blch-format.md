# `.blch` の形式と実行 API (約束1)

Blockly CHaser が保存するプログラムファイル `.blch` の中身と、その中の `program.js` が使える関数 (実行 API) の約束。
**この約束の持ち主は Blockly CHaser (このリポジトリ)。** 参加アプリ (CHaser Client) と CHaser Server は、ここを写して従う。
変えるときはここを先に直し、写す側には、どのコミットから写したかを記録してもらう。

## `.blch` の中身

`.blch` は zip。

| ファイル | 中身 | 使う人 |
|---|---|---|
| `program.json` | ブロックの配置 (Blockly の保存形式) | Blockly CHaser (読み込み) |
| `program.js` | 実行用の JavaScript。Blockly CHaser の中で動くものと同じ生成器で作り、ブロックの強調 (`highlightBlock`) は入れない | 参加アプリ・サーバー (実行する) |
| `program.py` | Python に変換したコード | 参加アプリ (「Python で見る」で表示するだけ。**実行しない**) |
| `info.json` | 下の表 | 版の確認 |

`info.json`:

| 項目 | 型 | 意味 |
|---|---|---|
| `savedAt` | 文字列 | 保存日時 (`2026/11/28 13:00:00`) |
| `version` | 文字列 | 保存した Blockly CHaser の版 |
| `apiVersion` | 整数 | 実行 API の版 (下)。`program.js` を含む `.blch` にだけある |
| `name` | 文字列 (無いこともある) | プログラムの名前。保存したときのファイル名 |

`program.js` も `apiVersion` も無い `.blch` は、この約束より前の版で保存したもの。
動かす側は「Blockly CHaser で開いて保存し直してください」と出す。読み込み (`program.json`) は今までどおりできる。

### `program.py` を実行しない理由

zip の中の `program.py` は手で差し替えられ、ブロックと違う中身にできる。CPython で動かすと、
見た目が普通のブロックでも PC のファイルに触れるプログラムになり得る。子ども同士はファイルを交換するので、
動かすのは JS-Interpreter の中で動く `program.js` だけにする。`program.js` が差し替えられていても、できるのは CHaser の操作だけ。

## 実行 API

`program.js` は JS-Interpreter の中で動き、見えるのは次の関数と変数だけ。
Node の `process` / `require` / `fs` などは見えない。

### 版 1

| 関数・変数 | 意味 |
|---|---|
| `get_ready()` | 周囲9マスを、9桁の数字列で返す |
| `move_player(dir)` / `put_wall(dir)` / `look(dir)` / `search(dir)` | 行動して、結果を9桁の数字列で返す。`dir` は `"top"` `"bottom"` `"left"` `"right"`。それ以外はエラー |
| `map_info` `look_info` `search_info` | 変数。`'000000000'` で始まる |
| `alert(text)` | ログに出す |
| `wait(秒)` | 待つ。1手の制限時間を消費する |
| `prompt()` | 空文字列を返す |
| `join(部屋, 名前)` | 何もしない (Blockly CHaser の「サーバーに参加」ブロック用) |
| `highlightBlock(id)` | 何もしない |
| `valueNum(text)` | 数にする |

サーバーとのやり取りは CHaser と同じ: 命令コード (`gr` / `wu` / `pu` / `lu` / `su` …) を送り、10個の整数
(先頭 = 継続フラグ + 周囲9マス) を受け取る。先頭が 0 ならゲームは終わりで、プログラムはその場で終える。

実行部分の見本は `packages/driver/js/launcher.mjs` (標準入出力の1行ずつで命令と応答をやり取りする)。
参加アプリとサーバーは、これを写して使う。

### 版を上げるとき

上の一覧に関数が増えたり意味が変わったりしたら、`apps/web/src/blockly/files.ts` の `BLCH_API_VERSION` を上げ、ここに新しい版の節を足す。
動かす側は、知らない版の `.blch` を動かさず「アプリを更新してください」と出す。
