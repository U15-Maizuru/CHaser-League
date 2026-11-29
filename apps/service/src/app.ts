// Web サービスを起動する。Blockly CHaser (部屋・対戦・観戦・マップ・画面の配信) を同じ http サーバーに取り付け、
// その前にリーグの API を置く。
//
//   /api/league/*  画面から使う。ログイン (招待コード) のあとは、署名つきクッキーのセッション   routes-league.ts
//   /api/runner/*  試合の実行プログラムから使う。合言葉 (Authorization: Bearer ...) が要る     routes-runner.ts
//   /api/admin/*   管理者の CLI から使う (招待コードの発行・失効・一覧、公開申請の承認)。別の合言葉が要る  routes-admin.ts
//   /league/*      リーグの画面 (apps/league-web のビルド)。そのほかは Blockly CHaser

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import type { Server } from 'socket.io';
import { attachGameServer, listen, type Catalog, type GameServer } from '@blockly-chaser/server';
import { AgentState } from './agent-state.js';
import { ApplyService } from './apply.js';
import { CodeAdmin } from './codes.js';
import type { ServiceConfig } from './config.js';
import { LeagueService } from './core.js';
import { adminRouter } from './routes-admin.js';
import { NicknameRules } from './nicknames.js';
import { ParticipantAdmin } from './participants.js';
import { leagueRouter } from './routes-league.js';
import { runnerRouter } from './routes-runner.js';
import { ServerLedger } from './server-ledger.js';
import { SessionSigner } from './session.js';
import { FileStore } from './store.js';

export interface RunningService {
  httpServer: http.Server;
  io: Server;
  game: GameServer;
  service: LeagueService;
  ledger: ServerLedger;
  apply: ApplyService;
  port: number;
  close(): Promise<void>;
}

export interface StartOptions {
  /** テスト用: 時計 */
  now?: () => number;
  /** テスト用: Blockly CHaser のルーム定義 (省略時は data/ から読む) */
  catalog?: Catalog;
  loginLimit?: number;
  applyLimit?: number;
  /** 管理 API で復元したあとに呼ぶ (index.ts が、同じプロセスでサービスを作り直して、ファイルを読み直す) */
  onRestored?: () => void;
}

export async function startService(config: ServiceConfig, options: StartOptions = {}): Promise<RunningService> {
  const now = options.now ?? Date.now;

  // ---- リーグ
  const store = new FileStore(config.dataDir);
  const service = new LeagueService(store, config, now);
  const ledger = new ServerLedger(store, config.inviteSecret, now);
  const signer = new SessionSigner(config.inviteSecret);
  const nicknames = new NicknameRules(ledger, store);
  const apply = new ApplyService(store, ledger, nicknames, config, now);

  // ---- HTTP: リーグの API を先に置き、残りは Blockly CHaser に渡す
  const app = express();
  const httpServer = http.createServer(app);
  const game = attachGameServer(httpServer, { ...(options.catalog ? { catalog: options.catalog } : {}), ...(config.corsOrigin ? { corsOrigin: config.corsOrigin } : {}) });
  app.set('trust proxy', 1); // Render などのリバースプロキシの後ろ。レート制限が IP を正しく見るため
  app.disable('x-powered-by');
  app.use('/api', helmet({ contentSecurityPolicy: false }));
  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  app.use('/api/league', leagueRouter({ service, ledger, apply, signer, config, now, loginLimit: options.loginLimit ?? 10, applyLimit: options.applyLimit ?? 5 }));
  if (config.runnerToken) app.use('/api/runner', runnerRouter({ service, token: config.runnerToken }));
  if (config.adminToken) {
    const codes = new CodeAdmin(ledger, nicknames, service, config, now);
    const participants = new ParticipantAdmin(service, ledger, nicknames, store);
    app.use(
      '/api/admin',
      adminRouter({
        codes,
        apply,
        service,
        ledger,
        participants,
        token: config.adminToken,
        agent: new AgentState(now),
        dataDir: config.dataDir,
        now,
        ...(options.onRestored ? { onRestored: options.onRestored } : {}),
      }),
    );
  }
  // リーグの画面 (apps/league-web のビルド)。Blockly CHaser の画面の「どのパスでも index.html を返す」より先に置く
  const leagueIndex = path.join(config.leagueWebDist, 'index.html');
  if (fs.existsSync(leagueIndex)) {
    app.use('/league', express.static(config.leagueWebDist, { index: false }));
    app.get(/^\/league(\/.*)?$/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache'); // 画面を更新したら、すぐに新しい版を読むように
      res.sendFile(leagueIndex);
    });
  }
  app.use(game.handler);

  const port = await listen(httpServer, config.port);

  // 実行プログラムが止まって試合を返さないとき、次の問い合わせを待たずに期限切れにする。古い申請も消す (1 時間に 1 回)
  const leaseTimer = setInterval(() => {
    service.expireLease();
    apply.prune();
  }, 30_000);
  leaseTimer.unref();

  return {
    httpServer,
    io: game.io,
    game: game.game,
    service,
    ledger,
    apply,
    port,
    close: async () => {
      clearInterval(leaseTimer);
      await game.close();
      httpServer.closeAllConnections?.();
    },
  };
}
