// Socket.io のイベントを受けて、ルームの確保・参加・対戦・観戦・切断を処理する (旧版 chaser/server.js の io.on('connection') 部分)。

import type { Server, Socket } from 'socket.io';
import { isChara, isDirection, ownsMatchRoom, sanitizeName, createRateLimiter } from './guard.js';
import { filterPlayerName } from './nameFilter.js';
import { validateRoom, type Side } from '@blockly-chaser/engine';
import { isValidCpuLevel, pickCpuSpec } from '@blockly-chaser/cpu';
import { EVENTS } from '@blockly-chaser/protocol';
import { Catalog, type RoomDef } from './catalog.js';
import { config } from './config.js';
import { GameRoom, type ActionKind, type Out } from './room.js';

interface Player {
  room: string;
  name: string;
  chara: Side;
}

const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export class GameServer {
  readonly rooms = new Map<string, GameRoom>();
  /** socket.id → 対戦に参加している人 */
  private players = new Map<string, Player>();
  /** socket.id → 観戦中のルーム */
  private lookers = new Map<string, string>();
  /** socket.id (=マッチの key) → マッチ用に確保したルーム */
  private matchRooms = new Map<string, string>();
  private limiter = createRateLimiter();
  private out: Out;

  constructor(
    private readonly io: Server,
    readonly catalog: Catalog,
  ) {
    this.out = {
      toRoom: (room, event, payload) => void this.io.in(room).emit(event, payload),
      toSocket: (id, event, payload) => void this.io.to(id).emit(event, payload),
    };
    for (const def of catalog.listPublic()) this.createRoom(def);
    this.io.on('connection', (socket) => this.onConnection(socket));
  }

  // ---- ルームの生成・破棄 ----

  createRoom(def: RoomDef): GameRoom {
    const room = new GameRoom(def, this.out, { onGameOver: (r) => this.onGameOver(r) });
    this.rooms.set(def.id, room);
    return room;
  }

  /** HTTP 経由でカタログに追加したルームを、対戦できる状態にする */
  registerRoom(id: string): boolean {
    const def = this.catalog.get(id);
    if (!def || this.rooms.has(id)) return false;
    this.sweepExpired();
    this.createRoom(def);
    return true;
  }

  /** 存在しなければ、合言葉つきルームの元になるルームを複製して作る。作れなければ undefined */
  private ensureRoom(id: string): GameRoom | undefined {
    const existing = this.rooms.get(id);
    if (existing) return existing;
    const def = this.catalog.copyForToken(id);
    return def ? this.createRoom(def) : undefined;
  }

  /** 有効期限が切れた一時ルームのうち、使われていないものを消す */
  sweepExpired(): void {
    for (const id of this.catalog.expiredTemporaryIds()) {
      const room = this.rooms.get(id);
      if (room && (room.match || room.seats.cool.taken || room.seats.hot.taken)) continue;
      this.removeRoom(id);
    }
  }

  private removeRoom(id: string): void {
    this.rooms.get(id)?.clearTimer();
    this.rooms.delete(id);
    this.catalog.remove(id);
  }

  /** 決着後: 参加者を部屋から外して初期状態に戻す。一時ルームは使い捨てなので削除する */
  private onGameOver(room: GameRoom): void {
    this.removeRoomMembers(room.id);
    if (room.def.deleteAt !== undefined) {
      this.removeRoom(room.id);
    } else {
      room.reset();
    }
  }

  private removeRoomMembers(roomId: string): void {
    for (const [sid, p] of this.players) {
      if (p.room !== roomId) continue;
      this.io.sockets.sockets.get(sid)?.leave(roomId);
      this.players.delete(sid);
    }
  }

  // ---- 接続 ----

  /** 例外でプロセスが落ちないよう、すべてのハンドラをこれ経由で登録する。切断以外は受付回数を制限する */
  private on(socket: Socket, event: string, handler: (arg?: any) => void | Promise<void>): void {
    socket.on(event, (arg?: unknown) => {
      if (event !== 'disconnect' && !this.limiter.allow(socket.id)) return;
      const fail = (e: unknown): void => {
        console.error(`socket handler error (${event}):`, e);
        this.out.toSocket(socket.id, EVENTS.ERROR, '処理中にエラーが発生しました');
      };
      try {
        const r = handler(arg);
        if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(fail);
      } catch (e) {
        fail(e);
      }
    });
  }

  private err(socket: Socket, message: string): void {
    this.out.toSocket(socket.id, EVENTS.ERROR, message);
  }

  private onConnection(socket: Socket): void {
    this.on(socket, EVENTS.CREATE_NEW_MAP, (json) => this.onCreateMap(socket, json));
    this.on(socket, EVENTS.PLAYER_JOIN, (msg) => this.onPlayerJoin(socket, msg));
    this.on(socket, EVENTS.MATCH_INIT, (msg) => this.onMatchInit(socket, msg));
    this.on(socket, EVENTS.MATCH_START_CHECK, () => this.onMatchStartCheck(socket));
    this.on(socket, EVENTS.MATCH_START, (msg) => this.onMatchStart(socket, msg));
    this.on(socket, EVENTS.PLAYER_JOIN_MATCH, (msg) => this.onPlayerJoinMatch(socket, msg));
    this.on(socket, EVENTS.RELEASE, (msg) => this.onRelease(socket, msg));
    this.on(socket, EVENTS.MOVE_PLAYER, (dir) => this.onAction(socket, 'walk', dir, EVENTS.MOVE_REC));
    this.on(socket, EVENTS.PUT_WALL, (dir) => this.onAction(socket, 'put', dir, EVENTS.PUT_REC));
    this.on(socket, EVENTS.LOOK, (dir) => this.onAction(socket, 'look', dir, EVENTS.LOOK_REC));
    this.on(socket, EVENTS.SEARCH, (dir) => this.onAction(socket, 'search', dir, EVENTS.SEARCH_REC));
    this.on(socket, EVENTS.GET_READY, () => this.onGetReady(socket));
    this.on(socket, EVENTS.LOOKER_JOIN, (msg) => this.onLookerJoin(socket, msg));
    this.on(socket, EVENTS.LEAVE_ROOM, () => this.onLeave(socket));
    this.on(socket, EVENTS.MATCH_END, (msg) => this.onMatchEnd(socket, msg));
    this.on(socket, 'disconnect', () => {
      this.limiter.forget(socket.id);
      this.onLeave(socket);
    });
  }

  // ---- ルーム作成 ----

  private async onCreateMap(socket: Socket, json: any): Promise<void> {
    const reply = (payload: unknown): void => this.out.toSocket(socket.id, EVENTS.MAP_CREATED, payload);
    if (!json || json.key !== config.commonKey) return reply({ status: 'error' });

    // room_id は内部キーとしてそのまま使うので、文字列であることと形式を確認する
    if (typeof json.room_id !== 'string' || !ROOM_ID_PATTERN.test(json.room_id)) {
      return reply({ status: 'error', errors: ['room_id の形式が正しくありません'] });
    }
    // 外部から来るルーム定義は経路によらず同じ検証を通す (HTTP の upload-map と条件をずらさないこと)
    const result = validateRoom(json);
    if (!result.ok) return reply({ status: 'error', errors: result.errors });

    if (this.rooms.has(json.room_id)) return reply({ status: 'error' });
    const cpu = json.cpu && typeof json.cpu === 'object' ? { turn: json.cpu.turn === 'cool' ? ('cool' as const) : ('hot' as const), level: json.cpu.level } : undefined;
    const def = this.catalog.addTemporary(result.value, json.room_id, cpu);
    if (!def) return reply({ status: 'error' });
    this.sweepExpired();
    this.createRoom(def);
    reply({ status: 'success' });
  }

  // ---- 参加 ----

  private async onPlayerJoin(socket: Socket, msg: any): Promise<void> {
    // room_id は以降で文字列として扱うため、型を先に確認する
    if (typeof msg?.room_id !== 'string') return this.err(socket, 'ルームIDが正しくありません');
    // 対戦相手・観戦者に公開される表示名のため、以降の参照より前にフィルタする
    const name = filterPlayerName(sanitizeName(msg.name, 'プレイヤー'));

    const room = this.ensureRoom(msg.room_id);
    if (!room) return this.err(socket, 'ルームが存在しません');

    if ((!room.seats.cool.taken || !room.seats.hot.taken) && !room.match) {
      let chara: Side;
      if (room.cpu) {
        // CPU が座る席の反対側に人が座る。両席が埋まるのですぐ始まる
        const human: Side = room.cpu.turn === 'cool' ? 'hot' : 'cool';
        room.sitCpu(room.cpu.turn);
        room.sit(human, name);
        chara = human;
      } else {
        chara = !room.seats.cool.taken ? 'cool' : 'hot';
        room.sit(chara, name);
      }
      this.seat(socket, room, name, chara);
      if (room.seats.hot.taken) room.scheduleStart();
    } else if (room.match) {
      // マッチモード: 主催者が release した席にだけ入れる
      let chara: Side | undefined;
      if (room.release) {
        if (room.release.cool && !room.seats.cool.taken) chara = 'cool';
        else if (room.release.hot && !room.seats.hot.taken) chara = 'hot';
      } else {
        return this.err(socket, '接続先サーバーは使用中です');
      }
      if (chara) {
        room.sit(chara, name);
        this.seat(socket, room, name, chara);
      }
    } else {
      this.err(socket, '接続先サーバーは満室です');
    }
  }

  private seat(socket: Socket, room: GameRoom, name: string, chara: Side): void {
    this.players.set(socket.id, { room: room.id, name, chara });
    socket.join(room.id);
    this.out.toRoom(room.id, EVENTS.JOINED_ROOM, room.joinedPayload());
  }

  // ---- マッチ(主催者がルームを確保して、参加者を release で受け入れる) ----

  private async onMatchInit(socket: Socket, msg: any): Promise<void> {
    if (typeof msg?.room_id !== 'string') return this.err(socket, 'ルームIDが正しくありません');
    const room = this.ensureRoom(msg.room_id);
    if (!room) return this.err(socket, 'ルームが存在しません');

    if (room.seats.cool.taken || room.seats.hot.taken) {
      return this.out.toSocket(socket.id, EVENTS.MATCH_INIT_REC, { error: '接続先サーバーは使用中です' });
    }
    if (this.matchRooms.has(socket.id)) {
      return this.out.toSocket(socket.id, EVENTS.MATCH_INIT_REC, { error: '他のサーバーでマッチ中です' });
    }
    this.matchRooms.set(socket.id, msg.room_id);
    room.match = true;
    this.out.toSocket(socket.id, EVENTS.MATCH_INIT_REC, { key: socket.id });

    if (room.cpu) {
      const cpuChara: Side = isChara(msg.player_chara) ? (msg.player_chara === 'cool' ? 'hot' : 'cool') : room.cpu.turn;
      room.cpu.turn = cpuChara;
      room.sitCpu(cpuChara);
      // プレイヤーが選んだ CPU レベルで、このマッチだけ上書きする (対戦後の reset で既定値へ戻る)
      if (isValidCpuLevel(msg.cpu_level)) room.cpu.level = msg.cpu_level;
      // このマッチで動かす CPU を決める (候補が複数ある段階はここで抽選する)
      room.cpu.spec = pickCpuSpec(room.cpu.level);
    }
  }

  private onMatchStartCheck(socket: Socket): void {
    const roomId = this.matchRooms.get(socket.id);
    if (!roomId) return this.err(socket, '不正な操作です');
    const room = this.rooms.get(roomId);
    if (!room) {
      this.matchRooms.delete(socket.id);
      return;
    }
    this.out.toSocket(socket.id, EVENTS.MATCH_START_CHECK_REC, room.bothSeated);
  }

  private onMatchStart(socket: Socket, msg: unknown): void {
    // 認証 → 存在確認 → 状態変更 の順を守る。入れ替えると認証前に未検証の room_id で状態を参照することになる
    if (!ownsMatchRoom(this.matchRooms, msg)) return this.err(socket, '不正な操作です');
    const room = this.rooms.get(msg.room_id);
    if (!room) return this.err(socket, 'ルームが存在しません');
    room.clearTimer();
    if (room.bothSeated) {
      room.match = false;
      room.scheduleStart();
    }
  }

  private async onPlayerJoinMatch(socket: Socket, msg: any): Promise<void> {
    if (typeof msg?.room_id !== 'string') return this.err(socket, 'ルームIDが正しくありません');
    const name = filterPlayerName(sanitizeName(msg.name, 'プレイヤー'));

    const wanted: unknown = msg.chara;
    const room = this.ensureRoom(msg.room_id);
    if (!room) return this.err(socket, 'ルームが存在しません');
    if (!ownsMatchRoom(this.matchRooms, msg)) return this.err(socket, '不正な操作です');

    const chara = isChara(wanted) ? wanted : undefined;
    if (chara && !room.seats[chara].taken) {
      room.sit(chara, name);
      this.seat(socket, room, name, chara);
    } else {
      this.err(socket, '接続先サーバーは使用中です');
    }
  }

  private onRelease(socket: Socket, msg: unknown): void {
    if (!ownsMatchRoom(this.matchRooms, msg)) return this.err(socket, '不正な操作です');
    const room = this.rooms.get(msg.room_id);
    const chara = (msg as { chara?: unknown }).chara;
    if (!room || !isChara(chara)) return;
    room.release ??= {};
    room.release[chara] = true;
  }

  private onMatchEnd(socket: Socket, msg: unknown): void {
    if (!ownsMatchRoom(this.matchRooms, msg)) return this.err(socket, '不正な操作です');
    this.matchRooms.delete(socket.id);
    const roomId = this.lookers.get(socket.id);
    if (roomId !== undefined) {
      socket.leave(roomId);
      this.lookers.delete(socket.id);
    }
  }

  // ---- 行動 ----

  private onGetReady(socket: Socket): void {
    const p = this.players.get(socket.id);
    const room = p && this.rooms.get(p.room);
    if (!p || !room) return;
    const seen = room.requestReady(p.chara);
    // 手番でないときは、中身のない応答を返す (旧版と同じ)
    this.out.toSocket(socket.id, EVENTS.GET_READY_REC, seen ? { rec_data: seen } : {});
  }

  private onAction(socket: Socket, kind: ActionKind, dir: unknown, recEvent: string): void {
    const p = this.players.get(socket.id);
    const room = p && this.rooms.get(p.room);
    if (!p || !room || !isDirection(dir)) return;
    const ok = room.act(p.chara, kind, dir, (seen) => this.out.toSocket(socket.id, recEvent, { rec_data: seen }));
    // look / search は、手番でないときも中身のない応答を返す (旧版と同じ)。walk / put は何も返さない
    if (!ok && (kind === 'look' || kind === 'search')) this.out.toSocket(socket.id, recEvent, {});
  }

  // ---- 観戦 ----

  private async onLookerJoin(socket: Socket, msg: unknown): Promise<void> {
    // 観戦対象のルームIDは文字列で渡される想定のため、型を先に確認する
    if (typeof msg !== 'string') return this.err(socket, 'ルームIDが正しくありません');
    const room = this.ensureRoom(msg);
    if (!room) return this.err(socket, 'ルームが存在しません');
    this.out.toSocket(socket.id, EVENTS.JOINED_ROOM, room.joinedPayload());
    this.lookers.set(socket.id, room.id);
    socket.join(room.id);
  }

  // ---- 退出・切断 ----

  private onLeave(socket: Socket): void {
    const p = this.players.get(socket.id);
    const room = p && this.rooms.get(p.room);
    if (p && room) {
      if (room.bothSeated && !room.match) {
        // 対戦中の離脱は負け
        room.forfeit(p.chara, '切断より');
      } else if (room.match) {
        room.seats[p.chara].taken = false;
        this.players.delete(socket.id);
      } else {
        // 相手待ちの間に抜けた: ルームを初期状態に戻す
        this.removeRoomMembers(room.id);
        room.reset();
      }
    } else if (this.lookers.has(socket.id)) {
      socket.leave(this.lookers.get(socket.id)!);
      this.lookers.delete(socket.id);
    }

    const matchId = this.matchRooms.get(socket.id);
    if (matchId === undefined) return;
    this.out.toRoom(matchId, EVENTS.ERROR, 'サーバー側から切断されました');
    const matchRoom = this.rooms.get(matchId);
    if (!matchRoom) {
      this.matchRooms.delete(socket.id);
      return;
    }
    // 同じルームを確保している別の人がいれば、ルームの確保は維持する
    const otherHolder = [...this.matchRooms].some(([sid, rid]) => sid !== socket.id && rid === matchId);
    if (matchRoom.bothSeated || !otherHolder) {
      // 対戦中に主催者が抜けた、または確保していた人が誰もいなくなった: ルームを初期状態に戻す。
      // 席が CPU だけ埋まった準備中のまま残すと、同じ合言葉で次に確保しようとしたとき「使用中」になってしまう (旧版にもあった不具合)
      this.removeRoomMembers(matchId);
      matchRoom.reset();
    }
    this.matchRooms.delete(socket.id);
  }
}
