// Socket.io のイベント定義。旧版 public/javascripts/socket_events.js と chaser/server.js を元にしている。
// ペイロードの一部は旧版ハンドラの精査が済んでおらず unknown/緩い型のまま (docs/rewrite/01-socket-spec.md 参照)。

import type { Direction, Side } from '@blockly-chaser/engine';

/** 旧版の綴り `updata_board` は新版で `update_board` に直す (サーバーとクライアントを同時に更新する) */
export const EVENTS = {
  // client -> server
  CREATE_NEW_MAP: 'create_new_map',
  PLAYER_JOIN: 'player_join',
  MATCH_INIT: 'match_init',
  MATCH_START_CHECK: 'match_start_check',
  MATCH_START: 'match_start',
  PLAYER_JOIN_MATCH: 'player_join_match',
  RELEASE: 'release',
  MOVE_PLAYER: 'move_player',
  GET_READY: 'get_ready',
  LOOK: 'look',
  SEARCH: 'search',
  PUT_WALL: 'put_wall',
  LOOKER_JOIN: 'looker_join',
  LEAVE_ROOM: 'leave_room',
  MATCH_END: 'match_end',
  // server -> client
  MAP_CREATED: 'map_created',
  JOINED_ROOM: 'joined_room',
  NEW_BOARD: 'new_board',
  UPDATE_BOARD: 'update_board',
  GET_READY_REC: 'get_ready_rec',
  MOVE_REC: 'move_rec',
  LOOK_REC: 'look_rec',
  SEARCH_REC: 'search_rec',
  PUT_REC: 'put_rec',
  MATCH_START_CHECK_REC: 'match_start_check_rec',
  MATCH_INIT_REC: 'match_init_rec',
  GAME_RESULT: 'game_result',
  ERROR: 'error',
} as const;

/** "<room_id>?<token>" 形式。合言葉つきルームの内部キー */
export type RoomKey = string;

export interface RecData {
  rec_data: number[] | false;
}

export interface BoardEffect {
  /** r=通常, l=look, s=search */
  t: 'r' | 'l' | 's';
  p: Side;
  d?: Direction;
}

export interface UpdateBoard {
  map_data: number[][];
  cool_score: number;
  hot_score: number;
  turn: number;
  effect: BoardEffect;
}

export interface GameResult {
  winner: Side | 'draw';
  info: string;
}

export interface MapCreated {
  status: 'success' | 'error';
  errors?: string[];
}

export interface ClientToServer {
  [EVENTS.CREATE_NEW_MAP]: (room: Record<string, unknown> & { key: string; room_id: string }) => void;
  [EVENTS.PLAYER_JOIN]: (msg: { room_id: RoomKey; name?: string }) => void;
  [EVENTS.MATCH_INIT]: (msg: unknown) => void;
  [EVENTS.MATCH_START_CHECK]: () => void;
  [EVENTS.MATCH_START]: (msg: { room_id: RoomKey; key: string }) => void;
  [EVENTS.PLAYER_JOIN_MATCH]: (msg: unknown) => void;
  [EVENTS.RELEASE]: (msg: { key: string; room_id: RoomKey; chara: Side }) => void;
  [EVENTS.GET_READY]: () => void;
  [EVENTS.MOVE_PLAYER]: (dir: Direction) => void;
  [EVENTS.LOOK]: (dir: Direction) => void;
  [EVENTS.SEARCH]: (dir: Direction) => void;
  [EVENTS.PUT_WALL]: (dir: Direction) => void;
  [EVENTS.LOOKER_JOIN]: (room: RoomKey) => void;
  [EVENTS.LEAVE_ROOM]: () => void;
  [EVENTS.MATCH_END]: (msg: { room_id: RoomKey; key: string }) => void;
}

export interface ServerToClient {
  [EVENTS.MAP_CREATED]: (r: MapCreated) => void;
  [EVENTS.JOINED_ROOM]: (msg: unknown) => void;
  [EVENTS.NEW_BOARD]: (msg: unknown) => void;
  [EVENTS.UPDATE_BOARD]: (msg: UpdateBoard) => void;
  [EVENTS.GET_READY_REC]: (r: RecData) => void;
  [EVENTS.MOVE_REC]: (r: RecData) => void;
  [EVENTS.LOOK_REC]: (r: RecData) => void;
  [EVENTS.SEARCH_REC]: (r: RecData) => void;
  [EVENTS.PUT_REC]: (r: RecData) => void;
  [EVENTS.MATCH_START_CHECK_REC]: (ok: boolean) => void;
  [EVENTS.MATCH_INIT_REC]: (r: { key: string } | { error: string }) => void;
  [EVENTS.GAME_RESULT]: (r: GameResult) => void;
  [EVENTS.ERROR]: (message: string) => void;
}
