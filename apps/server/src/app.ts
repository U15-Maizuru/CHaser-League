import http from 'node:http';
import { Server } from 'socket.io';
import { Catalog } from './catalog.js';
import { GameServer } from './gameServer.js';
import { createHttpApp } from './http.js';

export interface RunningServer {
  httpServer: http.Server;
  io: Server;
  game: GameServer;
  catalog: Catalog;
  port: number;
  close(): Promise<void>;
}

/** HTTP と Socket.io を起動する。port に 0 を渡すと空いているポートを使う (テスト用) */
export async function startServer(opt: { port: number; catalog?: Catalog; corsOrigin?: string }): Promise<RunningServer> {
  const catalog = opt.catalog ?? new Catalog();
  if (!opt.catalog) catalog.loadPermanent();

  const httpServer = http.createServer();
  const io = new Server(httpServer, { cors: { origin: opt.corsOrigin ?? false } });
  const game = new GameServer(io, catalog);
  httpServer.on('request', createHttpApp(game));

  // ポートが使用中などで開けないときは、呼び出し側が別のポートを試せるよう、エラーで知らせる
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(opt.port, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : opt.port;

  return {
    httpServer,
    io,
    game,
    catalog,
    port,
    close: async () => {
      for (const room of game.rooms.values()) room.clearTimer();
      await io.close();
      httpServer.closeAllConnections?.();
    },
  };
}
