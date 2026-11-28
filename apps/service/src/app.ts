// Web サービスを起動する。Blockly CHaser (部屋・対戦・観戦・マップ・画面の配信) を同じ http サーバーに取り付け、
// その前にリーグの API を置く。

import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import type { Server } from 'socket.io';
import { attachGameServer, listen, type Catalog, type GameServer } from '@blockly-chaser/server';
import type { ServiceConfig } from './config.js';
import { LeagueService } from './core.js';
import { leagueRouter } from './routes-league.js';
import { ServerLedger } from './server-ledger.js';
import { SessionSigner } from './session.js';
import { FileStore } from './store.js';

export interface RunningService {
  httpServer: http.Server;
  io: Server;
  game: GameServer;
  service: LeagueService;
  ledger: ServerLedger;
  port: number;
  close(): Promise<void>;
}

export interface StartOptions {
  /** テスト用: 時計 */
  now?: () => number;
  /** テスト用: Blockly CHaser のルーム定義 (省略時は data/ から読む) */
  catalog?: Catalog;
  loginLimit?: number;
}

export async function startService(config: ServiceConfig, options: StartOptions = {}): Promise<RunningService> {
  const now = options.now ?? Date.now;

  // ---- リーグ
  const store = new FileStore(config.dataDir);
  const service = new LeagueService(store, config, now);
  const ledger = new ServerLedger(store, config.inviteSecret, now);
  const signer = new SessionSigner(config.inviteSecret);

  // ---- HTTP: リーグの API を先に置き、残りは Blockly CHaser に渡す
  const app = express();
  const httpServer = http.createServer(app);
  const game = attachGameServer(httpServer, { ...(options.catalog ? { catalog: options.catalog } : {}), ...(config.corsOrigin ? { corsOrigin: config.corsOrigin } : {}) });
  app.set('trust proxy', 1); // Render などのリバースプロキシの後ろ。レート制限が IP を正しく見るため
  app.disable('x-powered-by');
  app.use('/api', helmet({ contentSecurityPolicy: false }));
  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  app.use('/api/league', leagueRouter({ service, ledger, signer, config, now, loginLimit: options.loginLimit ?? 10 }));
  app.use(game.handler);

  const port = await listen(httpServer, config.port);

  return {
    httpServer,
    io: game.io,
    game: game.game,
    service,
    ledger,
    port,
    close: async () => {
      await game.close();
      httpServer.closeAllConnections?.();
    },
  };
}
