import http from 'node:http';
import express, { type Express } from 'express';
import { Server } from 'socket.io';
import { Catalog } from './catalog.js';
import { GameServer } from './gameServer.js';
import { createHttpApp } from './http.js';

// ほかのサーバー (CHaser League の Web サービスなど) に組み込むときに使うもの
export { Catalog } from './catalog.js';
export { GameServer } from './gameServer.js';
export { webAssetHeaders } from './http.js';
export { FALLBACK_NAME, filterPlayerName } from './nameFilter.js';

export interface GameStack {
  io: Server;
  game: GameServer;
  catalog: Catalog;
  /** Blockly CHaser の HTTP の受け手 (API・BGM・画面の配信)。組み込む側の express の最後に付ける */
  handler: Express;
  /** 部屋のタイマーと Socket.io を止める (http サーバーは止めない) */
  close(): Promise<void>;
}

export interface GameOptions {
  /** 部屋の定義。省略時は data/ の常設の部屋を読む */
  catalog?: Catalog;
  corsOrigin?: string;
}

/**
 * Blockly CHaser (部屋・対戦・観戦・マップ・画面の配信) を、既存の http サーバーに取り付ける。
 *
 * httpServer には、先に request の受け手 (express など) を付けておくこと。Socket.io は、作られた時点の受け手を
 * 包んで /socket.io/ への要求を横取りする。あとから付けると、ポーリングの要求に express も応答してしまい、
 * 「応答を 2 回書こうとした」エラー (ERR_HTTP_HEADERS_SENT) になる。返す handler は、その受け手の最後に付ける。
 */
export function attachGameServer(httpServer: http.Server, opt: GameOptions = {}): GameStack {
  const catalog = opt.catalog ?? new Catalog();
  if (!opt.catalog) catalog.loadPermanent();
  const io = new Server(httpServer, { cors: { origin: opt.corsOrigin ?? false } });
  const game = new GameServer(io, catalog);
  return {
    io,
    game,
    catalog,
    handler: createHttpApp(game),
    close: async () => {
      for (const room of game.rooms.values()) room.clearTimer();
      await io.close();
    },
  };
}

/** http サーバーを port で開く。開けないとき (ポートが使用中など) は、呼び出し側が別のポートを試せるよう、エラーで知らせる */
export async function listen(httpServer: http.Server, port: number): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });
  const address = httpServer.address();
  return typeof address === 'object' && address ? address.port : port;
}

export interface RunningServer {
  httpServer: http.Server;
  io: Server;
  game: GameServer;
  catalog: Catalog;
  port: number;
  close(): Promise<void>;
}

/** Blockly CHaser だけのサーバーを起動する。port に 0 を渡すと空いているポートを使う (テスト用) */
export async function startServer(opt: { port: number } & GameOptions): Promise<RunningServer> {
  const app = express();
  const httpServer = http.createServer(app);
  const stack = attachGameServer(httpServer, opt);
  app.use(stack.handler);
  const port = await listen(httpServer, opt.port);
  return {
    httpServer,
    io: stack.io,
    game: stack.game,
    catalog: stack.catalog,
    port,
    close: async () => {
      await stack.close();
      httpServer.closeAllConnections?.();
    },
  };
}
