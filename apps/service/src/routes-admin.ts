// 管理 API (/api/admin/*)。合言葉 (Authorization: Bearer ...) が要る。管理アプリと、管理者の PC の CLI (`invite remote`) から使う。
// ここには、合言葉の確かめと、大きな本文を受けるもの (バックアップと復元・代理エントリー・組み込みの AI の登録) を置く。ほかは:
//   routes-admin-operations.ts  運営: 状況・リーグの設定・保守プログラム・順位表・お知らせと連絡先・管理に使うスマホ
//   routes-admin-people.ts      人: 一括発行・グループ・コード・参加者・ニックネームの申請・許可待ち

import fs from 'node:fs';
import path from 'node:path';
import express, { type Router } from 'express';
import { buildLeagueSettings } from './admin-views.js';
import type { AgentState } from './agent-state.js';
import { createBackup, parseBackup, restoreBackup, summarize } from './backup.js';
import type { CodeAdmin } from './codes.js';
import type { LeagueService } from './core.js';
import type { DeviceRegistry } from './devices.js';
import { bearer, handle, requireJson, sendCompressedJson } from './http.js';
import type { JoinService } from './join.js';
import type { NameRequests } from './name-requests.js';
import type { ParticipantAdmin } from './participants.js';
import type { ReviewAdmin } from './reviews.js';
import { registerOperationRoutes } from './routes-admin-operations.js';
import { registerPeopleRoutes } from './routes-admin-people.js';
import type { ServerLedger } from './server-ledger.js';
import type { FileStore } from './store.js';
import type { AdminStatus } from '@league/invite';
import { registerOrganizerAdminRoutes, type OrganizerAdminDeps } from './routes-admin-organizers.js';

export interface AdminRouteDeps {
  codes: CodeAdmin;
  join: JoinService;
  /** 許可待ちの人の、一覧・許可・取り消し */
  reviews: ReviewAdmin;
  service: LeagueService;
  ledger: ServerLedger;
  participants: ParticipantAdmin;
  /** 本人が出した、ニックネームの申請 */
  nameRequests: NameRequests;
  /** 管理に使うスマホの登録 */
  devices: DeviceRegistry;
  /** サーバーの状況 (admin-views.ts の buildStatus) */
  status: () => AdminStatus;
  /** 主催者の管理 */
  organizers: OrganizerAdminDeps;
  token: string;
  /** 保守プログラムからの報告 (メモリ) */
  agent: AgentState;
  /** 完全バックアップの取得・復元に使う、データの置き場 */
  dataDir: string;
  now: () => number;
  /** 復元でファイルを置き換えたあとに呼ぶ (メモリの状態を捨てて、ファイルを読み直すため)。応答を返したあとに呼ばれる */
  onRestored?: () => void;
  /** 戻したあと、読み直すまで、書かせないようにするため */
  store: FileStore;
}

export function adminRouter(deps: AdminRouteDeps): Router {
  const { join, service, participants } = deps;
  const router = express.Router();
  router.use(bearer(deps.token));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // 一括発行の応答には、参加コードが入る
    next();
  });
  // 完全バックアップ (戻せる形式)。ニックネーム・プログラムが入る。pairs=1 で棋譜も入れる
  router.get('/backup', (req, res) => {
    const now = deps.now();
    const backup = createBackup(deps.dataDir, now, { includePairs: req.query.pairs === '1' });
    service.operations.markBackup(now);
    sendCompressedJson(req, res, { ok: true, backup });
  });

  // 復元。ほかより大きな本文を受けるので、小さい上限の JSON の解析より先に置く。confirm がなければ、中身を確かめて返すだけ。
  // 置き換える前に、いまの状態を pre-restore.json に残す。置き換えたあと、メモリの状態を捨てて、読み直す (onRestored)
  router.post(
    '/restore',
    express.json({ limit: '200mb' }),
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { backup?: unknown; confirm?: unknown; latest?: unknown };
      const backup = parseBackup(body.backup);
      const summary = summarize(backup);
      if (body.confirm !== true) return void res.json({ ok: true, restored: false, summary });
      deps.store.assertWritable(); // 管理アプリと常設の PC が、ほとんど同時に戻そうとしたときは、先の 1 つだけ
      fs.writeFileSync(path.join(deps.dataDir, 'pre-restore.json'), JSON.stringify(createBackup(deps.dataDir, deps.now(), { includePairs: true })), 'utf8');
      // latest: いちばん新しいバックアップだと、呼ぶ側が伝えたとき (戻したスマホと主催者を止めない)。伝えなければ、止める
      restoreBackup(deps.dataDir, backup, deps.now(), { latest: body.latest === true });
      service.operations.markBackup(deps.now()); // 戻した中身は、バックアップにあるもの
      if (deps.onRestored) deps.store.closeForRestore(); // 読み直すまでに届いた試合の結果などで、戻したデータを上書きしないように
      console.log(`[league] 管理アプリの操作で、${new Date(backup.createdAt).toISOString()} のバックアップから復元しました (復元前の状態は pre-restore.json)`);
      res.json({ ok: true, restored: true, summary, restarting: deps.onRestored !== undefined });
      if (deps.onRestored) res.once('finish', () => setTimeout(deps.onRestored!, 200));
    }),
  );

  // 代理エントリー: 本人の許可を得て預かったプログラムを、その人の提出として登録する。
  // プログラムは最大 100KB なので、ほかより大きな本文を受ける (リーグの画面からの提出と同じ上限)
  router.post(
    '/participants/:userId/submission',
    express.json({ limit: '256kb' }),
    requireJson,
    handle((req, res) => {
      const entry = participants.submitFor(String(req.params.userId), (req.body ?? {}) as { language?: unknown; source?: unknown });
      res.status(201).json({ ok: true, entry, participants: participants.list() });
    }),
  );

  // 組み込みの AI の登録・差し替え・削除。返事は、リーグの設定 (AI の一覧を含む。ソースは含まない)。
  // プログラムが入るので、代理エントリーと同じ大きさの本文を受ける
  router.post(
    '/anchors',
    express.json({ limit: '256kb' }),
    requireJson,
    handle((req, res) => {
      service.anchors.add(req.body);
      res.status(201).json({ ok: true, ...buildLeagueSettings(service, join) });
    }),
  );

  router.post(
    '/anchors/:key',
    express.json({ limit: '256kb' }),
    requireJson,
    handle((req, res) => {
      service.anchors.update(String(req.params.key), req.body);
      res.json({ ok: true, ...buildLeagueSettings(service, join) });
    }),
  );

  // 定義ファイル (*.anchor.json) の中身。登録するときと同じ形で、ソースも含む (管理アプリが手元に保存する)
  router.get(
    '/anchors/:key/definition',
    handle((req, res) => {
      res.json({ ok: true, definition: service.anchors.definition(String(req.params.key)) });
    }),
  );

  router.post(
    '/anchors/:key/delete',
    express.json({ limit: '256kb' }),
    requireJson,
    handle((req, res) => {
      service.anchors.remove(String(req.params.key));
      res.json({ ok: true, ...buildLeagueSettings(service, join) });
    }),
  );

  router.use(express.json({ limit: '64kb' })); // 一括発行は、最大 500 人ぶんのニックネームが入る

  // ほかは、内容ごとのファイルに分けてある
  registerOperationRoutes(router, deps);
  registerPeopleRoutes(router, deps);
  registerOrganizerAdminRoutes(router, deps.organizers);

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
