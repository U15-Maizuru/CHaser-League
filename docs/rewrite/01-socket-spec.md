# Socket.io 仕様 (旧版 `chaser/server.js` + `public/javascripts/socket_events.js`)

根拠: イベント定義と各ハンドラ冒頭・emit 呼び出し箇所の確認。**各イベントのペイロード全フィールドは未精査**。`packages/protocol` 作成時に server.js の該当ハンドラを読んで型を確定する。

## client → server
| イベント | 値 | 送信元で確認できたペイロード |
|---|---|---|
| CREATE_NEW_MAP | create_new_map | ルーム定義 JSON + `key`(=COMMON_KEY)。`room_id` は `/^[A-Za-z0-9_-]{1,64}$/`、`validate_room` を必ず通す |
| PLAYER_JOIN | player_join | `{room_id, name, ...}` (`encode_core.js` は `options.joinEvent` で切替) |
| MATCH_INIT / MATCH_START_CHECK / MATCH_START / MATCH_END | match_* | `MATCH_START`/`MATCH_END`: `{room_id: "<id>?<token>", key}` |
| PLAYER_JOIN_MATCH | player_join_match | 未精査 |
| RELEASE | release | `{key, room_id, chara}` |
| GET_READY | get_ready | なし |
| MOVE_PLAYER / LOOK / SEARCH / PUT_WALL | | 方向文字列 `"top"|"bottom"|"left"|"right"` |
| LOOKER_JOIN | looker_join | 文字列 `"<room_id>?<token>"` |
| LEAVE_ROOM / DISCONNECT | | なし |

## server → client
MAP_CREATED(`{status, errors?}`) / JOINED_ROOM / NEW_BOARD / **`updata_board`** (綴りはサーバー実装のまま。**新版では `update_board` に直してよいが、旧クライアントとの通信は想定しないので同時に統一する**) / GET_READY_REC / MOVE_REC / LOOK_REC / SEARCH_REC / PUT_REC (いずれも `{rec_data}`) / MATCH_START_CHECK_REC(bool) / MATCH_INIT_REC(`{key}` or `{error}`) / GAME_RESULT(`{winner:"cool"|"hot"|"draw", info}`) / ERROR(文字列)

`UPDATE_BOARD` ペイロード: `{map_data, cool_score, hot_score, turn, effect:{t, p, d?}}`

## 守るべき挙動
- 全ハンドラは `safeOn` 経由: 例外は ERROR を返しプロセスを落とさない。DISCONNECT 以外はソケットごとのレート制限。
- ターン制: `turn` フラグと `getready` フラグで「get_ready → 行動 → get_ready…」の順序を強制。
- ターン制限時間: ルームの `timeout` 秒 (未設定は10秒)。超過で相手の勝ち。
- ルーム自動削除: `config.deleteRoomTime` (既定60分)。
- 合言葉つきルームは `room_id?token` を内部キーにする。
