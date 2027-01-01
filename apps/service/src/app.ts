// Web サービスを起動する。Blockly CHaser (部屋・対戦・観戦・マップ・画面の配信) を同じ http サーバーに取り付け、
// その前にリーグの API を置く。
//
//   /api/league/*  画面から使う。ログイン (参加コード) のあとは、署名つきクッキーのセッション   routes-league.ts
//   /api/runner/*  試合の実行プログラムから使う。合言葉 (Authorization: Bearer ...) が要る     routes-runner.ts
//   /api/admin/*   管理者の CLI から使う (参加コードの発行・失効・一覧、一般参加と許可待ち)。別の合言葉が要る  routes-admin.ts
//   /api/mobile/*  スマホの管理画面から使う。PC の管理アプリで登録したスマホのクッキー (許可リストの操作だけ)  routes-mobile.ts
//   /api/organizer/* 主催者の画面から使う。パスキーでログインした証し (Authorization: Bearer。クッキーは使わない)   routes-organizer.ts
//   /manage/*      スマホの管理画面 (apps/manage-web のビルド)
//   /organize/*    主催者の画面 (apps/organize-web のビルド)
//   そのほかは Blockly CHaser

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { serialOfUserId } from '@league/invite';
import type { Server } from 'socket.io';
import { attachGameServer, listen, webAssetHeaders, type Catalog, type GameServer } from '@blockly-chaser/server';
import { AgentState } from './agent-state.js';
import { buildStatus } from './admin-views.js';
import { JoinService } from './join.js';
import { ReviewAdmin } from './reviews.js';
import { CodeAdmin } from './codes.js';
import type { ServiceConfig } from './config.js';
import { LeagueService } from './core.js';
import { DeviceRegistry } from './devices.js';
import { MobileNotifier, createWebPushSender, type PushSender } from './push.js';
import { mobileRouter } from './routes-mobile.js';
import { adminPageSecurity } from './page-security.js';
import { OrganizerRegistry } from './organizers.js';
import { OrganizerOps } from './organizer-ops.js';
import { OrganizerNotifier } from './organizer-notifier.js';
import { organizerRouter } from './routes-organizer.js';
import { adminRouter } from './routes-admin.js';
import { NameRequests } from './name-requests.js';
import { NicknameRules } from './nicknames.js';
import { ParticipantAdmin } from './participants.js';
import { tidyUp } from './purge.js';
import { leagueRouter } from './routes-league.js';
import { runnerRouter } from './routes-runner.js';
import { ServerLedger } from './server-ledger.js';
import { SessionSigner } from './session.js';
import { FileStore, RESTORING_MESSAGE } from './store.js';

export interface RunningService {
  httpServer: http.Server;
  io: Server;
  game: GameServer;
  service: LeagueService;
  ledger: ServerLedger;
  join: JoinService;
  reviews: ReviewAdmin;
  /** スマホへの通知の判定 (管理 API を開いていないときは null) */
  notifier: MobileNotifier | null;
  /** 主催者のスマホへの通知の判定 (管理 API を開いていないときは null) */
  organizerNotifier: OrganizerNotifier | null;
  port: number;
  close(): Promise<void>;
}

export interface StartOptions {
  /** テスト用: 時計 */
  now?: () => number;
  /** テスト用: Blockly CHaser のルーム定義 (省略時は data/ から読む) */
  catalog?: Catalog;
  loginLimit?: number;
  /** テスト用: 一般参加の連打止めの上限 (IP ごと、1 時間) */
  joinLimit?: number;
  /** テスト用: スマホ登録の試行の上限 */
  pairLimit?: number;
  /** テスト用: 主催者の入口 (主催者コード・パスキーのログイン) の失敗の上限 */
  organizerLimit?: number;
  /** テスト用: 通知の送り先 (省略時は web-push で送る) */
  push?: PushSender;
  /** 管理 API で復元したあとに呼ぶ (index.ts が、同じプロセスでサービスを作り直して、ファイルを読み直す) */
  onRestored?: () => void;
}

export async function startService(config: ServiceConfig, options: StartOptions = {}): Promise<RunningService> {
  const now = options.now ?? Date.now;

  // ---- リーグ
  const store = new FileStore(config.dataDir);
  const service = new LeagueService(store, config, now);
  const ledger = new ServerLedger(store, config.inviteSecret, now);
  // 人について、台帳に聞く: 仮ID のままか (仮IDを出さず、呼び名にする)・グループ (グループの中の順位と、ニックネームを見せ合う仲間)・グループの範囲の決まり
  const bySerial = <T>(userId: string, f: (serial: number) => T, none: T): T => {
    const serial = serialOfUserId(userId);
    return serial === null ? none : f(serial);
  };
  service.usePeople({
    isProvisional: (userId) => bySerial(userId, (s) => ledger.isProvisional(s), false),
    groupOf: (userId) => bySerial(userId, (s) => ledger.groupOf(s), undefined),
    circleOf: (userId) => bySerial(userId, (s) => ledger.circleOf(s), undefined),
    visibilityOf: (userId) => bySerial(userId, (s) => ledger.visibilityOf(s), undefined),
    isUnderReview: (userId) => bySerial(userId, (s) => ledger.isUnderReview(s), false),
    isStopped: (userId) => bySerial(userId, (s) => ledger.isStopped(s), false),
    isSelfJoinGroup: (userId) => bySerial(userId, (s) => ledger.isSelfJoinGroup(s), false),
    stopForWarning: (userId) => bySerial(userId, (s) => ledger.stopForWarning(s, now()), false),
    candidateLimitOf: (userId) => bySerial(userId, (s) => ledger.candidateLimitOf(s), 0),
  });
  const signer = new SessionSigner(config.inviteSecret);
  const nicknames = new NicknameRules(ledger);
  const join = new JoinService(store, ledger, config, now);
  const reviews = new ReviewAdmin(ledger, service, now);
  // 一般参加の人に強い警告が出たら、一般参加の受付を、しばらく止める (作り直して、続けて試せないように)
  service.onHold = (userId) => {
    if (bySerial(userId, (s) => ledger.isSelfJoinGroup(s), false)) join.pauseAfterWarning();
  };
  const participants = new ParticipantAdmin(service, ledger, nicknames, store);
  // 本人が出す、ニックネームの申請 (承認は、管理 API から)
  const nameRequests = new NameRequests(ledger, nicknames, participants, service, now);

  // ---- HTTP: リーグの API を先に置き、残りは Blockly CHaser に渡す
  const app = express();
  const httpServer = http.createServer(app);
  const game = attachGameServer(httpServer, { ...(options.catalog ? { catalog: options.catalog } : {}), ...(config.corsOrigin ? { corsOrigin: config.corsOrigin } : {}) });
  app.set('trust proxy', 1); // Render などのリバースプロキシの後ろ。レート制限が IP を正しく見るため
  app.disable('x-powered-by');
  app.use('/api', helmet({ contentSecurityPolicy: false }));
  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  // バックアップから戻したあと、読み直すまでのあいだは、メモリに戻す前の状態が残っているので、API では答えない (途中だった要求の保存は、FileStore が断る)
  app.use('/api', (_req, res, next) => {
    if (!store.closedForRestore) return next();
    res.status(503).setHeader('Retry-After', '5');
    res.json({ ok: false, error: RESTORING_MESSAGE });
  });
  app.use('/api/league', leagueRouter({ service, ledger, join, nameRequests, signer, config, now, loginLimit: options.loginLimit ?? 30, joinLimit: options.joinLimit ?? 30 }));
  if (config.runnerToken) app.use('/api/runner', runnerRouter({ service, token: config.runnerToken }));
  let notifier: MobileNotifier | null = null;
  let organizerNotifier: OrganizerNotifier | null = null;
  if (config.adminToken) {
    const codes = new CodeAdmin(ledger, nicknames, service, config, now);
    const agent = new AgentState(now);
    const devices = new DeviceRegistry(store, config.inviteSecret, now);
    const sender = options.push ?? createWebPushSender(store, config.pushSubject);
    // 主催者 (自分のグループを、主催者の画面で回す人)。docs/league/organizer.md
    const organizers = new OrganizerRegistry(store, config.inviteSecret, now);
    const organizerOps = new OrganizerOps({ registry: organizers, codes, ledger, participants, nameRequests, service, config, now });
    nameRequests.useDelegation(() => organizers.delegatedGroups()); // 主催者にまかせたグループの名前の申請は、管理者の「確認待ち」から外す
    codes.useOrganizers({
      organizerOf: (g) => {
        const o = organizers.ownerOf(g);
        return o ? { id: o.id, name: o.name, pending: o.pendingGroups.includes(g) } : undefined;
      },
      groupDeleted: (g) => organizers.forgetGroup(g),
    });
    const status = () => buildStatus({ service, join, ledger, codes, agent, nameRequests, pendingGroupCount: () => organizers.pendingGroupCount(), accessRevokedAt: () => Math.max(devices.lastRemovedAt() ?? 0, organizers.lastRevokedAt() ?? 0) || null });
    const mobileNotifier = new MobileNotifier({ devices, sender, ledger, store, now, status });
    notifier = mobileNotifier;
    organizerNotifier = new OrganizerNotifier({ registry: organizers, ops: organizerOps, sender, now, notifyAdmins: (p, u) => mobileNotifier.notifyAdmins(p, u) });
    app.use(
      '/api/organizer',
      organizerRouter({
        registry: organizers,
        ops: organizerOps,
        config,
        events: { notifyAdmins: (p, u) => mobileNotifier.notifyAdmins(p, u) },
        vapidPublicKey: () => sender.publicKey,
        loginLimit: options.organizerLimit ?? 20,
      }),
    );
    // スマホの管理画面 (登録したスマホだけ。管理の合言葉は使わない)
    app.use('/api/mobile', mobileRouter({ devices, join, reviews, service, participants, nameRequests, status, sender, notifier, secureCookies: config.secureCookies, pairLimit: options.pairLimit ?? 10 }));
    app.use(
      '/api/admin',
      adminRouter({
        codes,
        join,
        reviews,
        service,
        ledger,
        participants,
        nameRequests,
        devices,
        status,
        organizers: { registry: organizers, ops: organizerOps, ledger, notifier: organizerNotifier },
        token: config.adminToken,
        agent,
        dataDir: config.dataDir,
        now,
        store,
        ...(options.onRestored ? { onRestored: options.onRestored } : {}),
      }),
    );
  }
  // リーグの画面 (apps/league-web のビルド)。Blockly CHaser の画面の「どのパスでも index.html を返す」より先に置く
  const leagueIndex = path.join(config.leagueWebDist, 'index.html');
  if (fs.existsSync(leagueIndex)) {
    app.use('/league', express.static(config.leagueWebDist, { index: false, setHeaders: webAssetHeaders(config.leagueWebDist) }));
    app.get(/^\/league(\/.*)?$/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache'); // 画面を更新したら、すぐに新しい版を読むように
      // 発行の依頼のページは、管理者が主催者に直接伝えるだけのページ。検索に出さない (docs/league/invite.md)
      if (/^\/league\/request\/?$/.test(req.path)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.sendFile(leagueIndex);
    });
  }
  // スマホの管理画面 (apps/manage-web のビルド)。Service Worker (通知) も、このフォルダから配る
  const manageIndex = path.join(config.manageWebDist, 'index.html');
  if (config.adminToken && fs.existsSync(manageIndex)) {
    app.use('/manage', adminPageSecurity()); // CSP・枠に入れさせない など (page-security.ts)
    app.use(
      '/manage',
      express.static(config.manageWebDist, {
        index: false,
        setHeaders: (res, file) => {
          if (/(^|[\\/])(sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); // 更新をすぐに反映する
        },
      }),
    );
    app.get(/^\/manage(\/.*)?$/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(manageIndex);
    });
  }
  // 主催者の画面 (apps/organize-web のビルド)。守りは、スマホの管理画面と同じ (page-security.ts)。通知の Service Worker も、ここから配る
  const organizeIndex = path.join(config.organizeWebDist, 'index.html');
  if (config.adminToken && fs.existsSync(organizeIndex)) {
    app.use('/organize', adminPageSecurity());
    app.use(
      '/organize',
      express.static(config.organizeWebDist, {
        index: false,
        setHeaders: (res, file) => {
          if (/(^|[\\/])(sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get(/^\/organize(\/.*)?$/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store'); // 主催者の画面は、控えを残さない
      res.sendFile(organizeIndex);
    });
  }
  app.use(game.handler);

  const port = await listen(httpServer, config.port);

  // 実行プログラムが止まって試合を返さないとき、次の問い合わせを待たずに期限切れにする
  let lastTidy = -Infinity;
  const leaseTimer = setInterval(() => {
    if (store.closedForRestore) return; // 戻したデータの読み直しを待っている
    service.expireLease();
    // 増え続けるデータの掃除 (失効した人の完全な削除・古い版の Entry の整理)。1 時間に 1 回
    if (now() - lastTidy >= 3_600_000) {
      lastTidy = now();
      tidyUp(ledger, service, now());
    }
    reviews.autoApprove(); // 一般参加の許可待ちで、条件を満たした人に、自動で対戦を許可する
    notifier?.check(); // スマホへの通知 (許可待ちの人・実行プログラムの停止・期限の 1 日前)
    organizerNotifier?.check(); // 主催者のスマホへの通知 (名前の申請・上限の 8 割・資格の期限)
  }, 30_000);
  leaseTimer.unref();

  return {
    httpServer,
    io: game.io,
    game: game.game,
    service,
    ledger,
    join,
    reviews,
    notifier,
    organizerNotifier,
    port,
    close: async () => {
      clearInterval(leaseTimer);
      await game.close();
      httpServer.closeAllConnections?.();
    },
  };
}
