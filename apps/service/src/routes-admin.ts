// 管理 API (/api/admin/*)。合言葉 (Authorization: Bearer ...) が要る。管理者の PC の CLI (`invite remote`) から使う。
// 招待コードの一括発行・一覧・失効と、公開申請の承認・却下。

import fs from 'node:fs';
import path from 'node:path';
import express, { type Router } from 'express';
import { buildLeagueSettings, buildStatus } from './admin-views.js';
import type { AgentState } from './agent-state.js';
import type { ApplyService } from './apply.js';
import { createBackup, parseBackup, restoreBackup, summarize } from './backup.js';
import type { CodeAdmin } from './codes.js';
import { MAX_DEVICES, type DeviceRegistry } from './devices.js';
import { PUBLIC_APPLY_GROUP } from '@league/invite';
import { ACTIVE_DAYS_MAX, type LeagueService, type Viewer } from './core.js';
import { bearer, handle, requireJson } from './http.js';
import type { NameRequests } from './name-requests.js';
import type { ParticipantAdmin } from './participants.js';
import { TimedSwitch } from './runtime-settings.js';
import { UserError } from './errors.js';

import type { ServerLedger } from './server-ledger.js';

export interface AdminRouteDeps {
  codes: CodeAdmin;
  apply: ApplyService;
  service: LeagueService;
  ledger: ServerLedger;
  participants: ParticipantAdmin;
  /** 本人が出した、ニックネームの申請 */
  nameRequests: NameRequests;
  /** 管理に使うスマホの登録 */
  devices: DeviceRegistry;
  token: string;
  /** 保守プログラムからの報告 (メモリ) */
  agent: AgentState;
  /** 完全バックアップの取得・復元に使う、データの置き場 */
  dataDir: string;
  now: () => number;
  /** 復元でファイルを置き換えたあとに呼ぶ (メモリの状態を捨てて、ファイルを読み直すため)。応答を返したあとに呼ばれる */
  onRestored?: () => void;
}

export function adminRouter(deps: AdminRouteDeps): Router {
  const { codes, apply, service, ledger, participants, nameRequests } = deps;
  const router = express.Router();
  /** URL の中のグループの ID */
  const groupId = (raw: string): number => (/^[0-9]{1,9}$/.test(raw) ? Number(raw) : Number.NaN);
  router.use(bearer(deps.token));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // 一括発行の応答には、招待コードが入る
    next();
  });
  // 完全バックアップ (戻せる形式)。ニックネーム・プログラム・申請の受付キーのハッシュが入る。pairs=1 で棋譜も入れる
  router.get('/backup', (req, res) => {
    res.json({ ok: true, backup: createBackup(deps.dataDir, deps.now(), { includePairs: req.query.pairs === '1' }) });
  });

  // 復元。ほかより大きな本文を受けるので、小さい上限の JSON の解析より先に置く。confirm がなければ、中身を確かめて返すだけ。
  // 置き換える前に、いまの状態を pre-restore.json に残す。置き換えたあと、メモリの状態を捨てて、読み直す (onRestored)
  router.post(
    '/restore',
    express.json({ limit: '200mb' }),
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { backup?: unknown; confirm?: unknown };
      const backup = parseBackup(body.backup);
      const summary = summarize(backup);
      if (body.confirm !== true) return void res.json({ ok: true, restored: false, summary });
      fs.writeFileSync(path.join(deps.dataDir, 'pre-restore.json'), JSON.stringify(createBackup(deps.dataDir, deps.now(), { includePairs: true })), 'utf8');
      restoreBackup(deps.dataDir, backup);
      console.log(`[league] 管理アプリの操作で、${new Date(backup.createdAt).toISOString()} のバックアップから復元しました (復元前の状態は pre-restore.json)`);
      res.json({ ok: true, restored: true, summary, restarting: deps.onRestored !== undefined });
      if (deps.onRestored) res.once('finish', () => setTimeout(deps.onRestored!, 200));
    }),
  );

  // 代理提出: 本人の許可を得て預かったプログラムを、その人の提出として登録する。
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

  router.use(express.json({ limit: '64kb' })); // 一括発行は、最大 500 人ぶんのニックネームが入る

  // 管理アプリのホームと、確認待ちの件数・実行プログラムの定期確認に使う
  router.get('/status', (_req, res) => {
    res.json({ ok: true, ...buildStatus({ service, apply, codes, agent: deps.agent }) });
  });

  // 一括発行 (講習会で配る、など)。ニックネームは、その場でサーバーの台帳に登録される。応答に、コードが入る
  router.post(
    '/issue',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { labels?: unknown; group?: unknown; groupName?: unknown; days?: unknown; noExpiry?: unknown; provisional?: unknown; provisionalDays?: unknown };
      res.status(201).json({ ok: true, ...codes.issueBatch(body.labels, { group: body.group, groupName: body.groupName, days: body.days, noExpiry: body.noExpiry, provisional: body.provisional, provisionalDays: body.provisionalDays }) });
    }),
  );

  // リーグの設定 (対戦から外すまでの日数・一時停止・お知らせ・ランキングの公開・公開申請の受付)。変えた値は保存されて、再起動しても残る
  const leagueSettings = () => buildLeagueSettings(service, apply);
  router.get('/settings', (_req, res) => {
    res.json({ ok: true, ...leagueSettings() });
  });

  router.post(
    '/settings',
    requireJson,
    handle((req, res) => {
      // 渡された設定だけ変える。どれかが正しくなければ、何も変えない (先に全部確かめる)
      const body = (req.body ?? {}) as { activeWithinDays?: unknown; paused?: unknown; anchorsEnabled?: unknown; publicRankingHours?: unknown; applyHours?: unknown };
      const { activeWithinDays: days, paused, anchorsEnabled, publicRankingHours, applyHours } = body;
      if (days === undefined && paused === undefined && anchorsEnabled === undefined && publicRankingHours === undefined && applyHours === undefined) {
        throw new UserError('変える設定がありません');
      }
      if (paused !== undefined && typeof paused !== 'boolean') throw new UserError('一時停止するかどうかの指定が正しくありません');
      if (anchorsEnabled !== undefined && typeof anchorsEnabled !== 'boolean') throw new UserError('組み込みの AI を使うかどうかの指定が正しくありません');
      if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > ACTIVE_DAYS_MAX)) {
        throw new UserError(`対戦から外すまでの日数は、1〜${ACTIVE_DAYS_MAX} の整数にしてください`);
      }
      const publicHours = publicRankingHours === undefined ? undefined : TimedSwitch.checkHours(publicRankingHours, 'ランキングを公開する');
      if (applyHours !== undefined) TimedSwitch.checkHours(applyHours, '申請を受け付ける');
      if (days !== undefined) service.setActiveWithinDays(days);
      if (paused !== undefined) service.operations.setPaused(paused);
      if (anchorsEnabled !== undefined) service.setAnchorsEnabled(anchorsEnabled);
      if (publicHours !== undefined) service.publicRanking.setHours(publicHours);
      if (applyHours !== undefined) apply.setOpenHours(applyHours);
      res.json({ ok: true, ...leagueSettings() });
    }),
  );

  // 保守プログラム (常設の PC) からの報告 (定期的に届く)。返事に、「このバックアップで戻して」の依頼が入る
  router.post(
    '/agent/report',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...deps.agent.report(req.body) });
    }),
  );

  // 管理アプリが見る、保守プログラムの状態 (バックアップの一覧・知らせ)。まだ報告がなければ null
  router.get('/agent', (_req, res) => {
    res.json({ ok: true, agent: deps.agent.current() });
  });

  // 保守プログラムの置き場のバックアップで、戻してほしいと頼む。保守プログラムが、次の報告のときに受け取って、戻す
  router.post(
    '/agent/restore-request',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, request: deps.agent.requestRestore((req.body as { name?: unknown } | undefined)?.name) });
    }),
  );

  // 保守プログラムの設定。管理アプリから決めて、保守プログラムが読んで従う。まだ決めていなければ null
  router.get('/watch', (_req, res) => {
    res.json({ ok: true, watch: service.operations.watch() });
  });

  router.post(
    '/watch',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, watch: service.operations.setWatch(req.body) });
    }),
  );

  // 順位表 (全員と、ニックネーム。行に、本人が選んでいる、順位表にのせる範囲が付く)。大会の結果の書き出し・印刷に使う。
  // ?group=ID: そのグループの人だけにして、順位を付け直す (行に、全体の順位が付く)。
  // ?posting=1: 掲示用。参加者が見るのと同じ (順位表にのせていない人を除いて、順位を付け直す。名前も、その範囲の参加者に見せるもの)
  router.get(
    '/ranking',
    handle((req, res) => {
      const posting = req.query.posting === '1';
      const id = req.query.group === undefined ? undefined : groupId(String(req.query.group));
      if (id !== undefined && !ledger.groupById(id)) throw new UserError('そのグループはありません', 404);
      // 掲示用の見る人: グループの表はそのグループの (だれでもない) 参加者、全体の表はどのグループでもない参加者
      const circle = id === undefined || id === PUBLIC_APPLY_GROUP ? undefined : id;
      const viewer: Viewer = posting ? { kind: 'participant', ...(circle !== undefined ? { circle } : {}) } : { kind: 'admin' };
      res.json({ ok: true, ...service.ranking({ viewer, ...(id !== undefined ? { group: id } : {}) }) });
    }),
  );

  // リーグの画面の上に出すお知らせ (text が空なら消す)。hours: 出す時間 (省略は、消すまで)
  router.post(
    '/notice',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { text?: unknown; hours?: unknown };
      service.operations.setNotice(body.text, body.hours);
      res.json({ ok: true, ...leagueSettings() });
    }),
  );

  // グループの一覧 (公開申請のグループが先頭。発行した数・有効な数つき)
  router.get('/groups', (_req, res) => {
    res.json({ ok: true, groups: codes.groups() });
  });

  // グループを作る・名前と有効日数を変える・消す (メンバーがいないものだけ)。ID は、画面には出さない
  router.post(
    '/groups',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { name?: unknown; validityDays?: unknown; loginKeep?: unknown };
      res.status(201).json({ ok: true, groups: codes.createGroup(body.name, body.validityDays, body.loginKeep) });
    }),
  );
  router.post(
    '/groups/:id',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { name?: unknown; validityDays?: unknown; loginKeep?: unknown; showRanking?: unknown; visibility?: unknown };
      const { name, validityDays, loginKeep, showRanking, visibility } = body;
      res.json({ ok: true, groups: codes.updateGroup(groupId(String(req.params.id)), { name, validityDays, loginKeep, showRanking, visibility }) });
    }),
  );
  // このグループの全員をログアウトさせる (コードもプログラムも、そのまま。講習会の終わりに)
  router.post(
    '/groups/:id/cut-sessions',
    requireJson,
    handle((req, res) => {
      codes.cutGroupSessions(groupId(String(req.params.id)));
      res.json({ ok: true });
    }),
  );
  router.post(
    '/groups/:id/delete',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, groups: codes.deleteGroup(groupId(String(req.params.id))) });
    }),
  );

  // 選んだコードを、既存のグループへ移す
  router.post(
    '/codes/move',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { serials?: unknown; group?: unknown };
      res.json({ ok: true, moved: codes.moveCodes(body.serials, body.group) });
    }),
  );

  // 選んだ人だけの、ログインを残す長さ (loginKeep: 'browser' か日数。null は、グループに従う)。次にログインしたときから効く
  router.post(
    '/codes/login-keep',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { serials?: unknown; loginKeep?: unknown };
      res.json({ ok: true, changed: codes.setLoginKeep(body.serials, body.loginKeep) });
    }),
  );

  // 選んだ人をログアウトさせる (コードもプログラムも、そのまま。その人は、コードでもう一度ログインする)
  router.post(
    '/codes/cut-sessions',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, cut: codes.cutSessions((req.body as { serials?: unknown } | undefined)?.serials) });
    }),
  );

  // 選んだコードを、まとめて失効させる (その人たちのプログラムも消す。すでに失効している人は、残っているプログラムだけを消す)
  router.post(
    '/codes/revoke',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...codes.revokeMany((req.body as { serials?: unknown } | undefined)?.serials) });
    }),
  );

  // 選んだコードの期限を延ばす (期限は台帳にあるので、延ばしても、コードは変わらない)
  router.post(
    '/codes/extend',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...codes.extendCodes((req.body ?? {}) as { serials?: unknown; days?: unknown; noExpiry?: unknown }) });
    }),
  );

  // 参加者 (提出した人) の一覧と、ニックネームの付け直し・対戦から外す
  router.get('/participants', (_req, res) => {
    res.json({ ok: true, participants: participants.list() });
  });

  router.post(
    '/participants/:userId/nickname',
    requireJson,
    handle((req, res) => {
      participants.rename(String(req.params.userId), (req.body as { nickname?: unknown } | undefined)?.nickname);
      res.json({ ok: true, participants: participants.list() });
    }),
  );

  router.post(
    '/participants/:userId/hidden',
    requireJson,
    handle((req, res) => {
      participants.setHidden(String(req.params.userId), (req.body as { hidden?: unknown } | undefined)?.hidden);
      res.json({ ok: true, participants: participants.list() });
    }),
  );

  router.post(
    '/participants/:userId/excluded',
    requireJson,
    handle((req, res) => {
      participants.setExcluded(String(req.params.userId), (req.body as { excluded?: unknown } | undefined)?.excluded);
      res.json({ ok: true, participants: participants.list() });
    }),
  );

  // 本人が出した、ニックネームの申請 (確認待ち。古い順)。承認・直して承認・却下。警告のないものは、まとめて承認できる
  router.get('/name-requests', (_req, res) => {
    res.json({ ok: true, requests: nameRequests.list() });
  });

  router.post(
    '/name-requests/approve-all',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...nameRequests.approveAll((req.body as { serials?: unknown } | undefined)?.serials) });
    }),
  );

  router.post(
    '/name-requests/:serial/approve',
    requireJson,
    handle((req, res) => {
      nameRequests.approve(Number(req.params.serial), (req.body as { nickname?: unknown } | undefined)?.nickname);
      res.json({ ok: true, requests: nameRequests.list() });
    }),
  );

  router.post(
    '/name-requests/:serial/reject',
    requireJson,
    handle((req, res) => {
      nameRequests.reject(Number(req.params.serial), (req.body as { reason?: unknown } | undefined)?.reason);
      res.json({ ok: true, requests: nameRequests.list() });
    }),
  );

  // 発行済みのコードの一覧 (コードそのものは入らない)
  router.get('/issued', (_req, res) => {
    res.json({ ok: true, issued: codes.issuedList() });
  });

  // 発行済みのコードを、もう一度見る (配ったコードをなくした人向け)
  router.get(
    '/codes/:serial',
    handle((req, res) => {
      res.json({ ok: true, code: codes.codeOf(req.params.serial) });
    }),
  );

  // 失効は、その人のプログラムを消して、対戦とランキングから外すことまで含む (消した数を erasedPrograms に数える)
  router.post(
    '/revoke',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...codes.revoke((req.body as { serial?: unknown } | undefined)?.serial) });
    }),
  );

  // 台帳と申請の写し (バックアップ用)。ニックネームが入る。受付キーのハッシュは入らない
  router.get('/export', (_req, res) => {
    res.json({ ok: true, ledger: ledger.snapshot(), applications: apply.list('all') });
  });

  // 公開申請の一覧 (受付キーは入らない)。?state=pending / approved / rejected (ないときは全部)
  router.get('/applications', (req, res) => {
    const s = req.query.state;
    const state = s === 'pending' || s === 'approved' || s === 'rejected' ? s : 'all';
    res.json({ ok: true, applications: apply.list(state) });
  });

  router.post(
    '/applications/:id/approve',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { nickname?: unknown };
      res.json({ ok: true, application: apply.approve(req.params.id, body.nickname) });
    }),
  );

  router.post(
    '/applications/:id/reject',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { reason?: unknown };
      res.json({ ok: true, application: apply.reject(req.params.id, body.reason) });
    }),
  );

  // ---- 管理に使うスマホの登録 (PC の管理アプリから)
  // ペアリングのコードを出す (1 回きり・10 分)。スマホは、これと引き換えに、自分だけの資格を受け取る
  router.post(
    '/devices/pair-code',
    requireJson,
    handle((_req, res) => {
      res.status(201).json({ ok: true, ...deps.devices.createPairCode() });
    }),
  );

  // 登録したスマホの一覧と、最近の操作の記録
  router.get('/devices', (_req, res) => {
    res.json({ ok: true, devices: deps.devices.list(), audit: deps.devices.recent(50), max: MAX_DEVICES });
  });

  // スマホの登録を解除する (そのスマホの資格は、すぐに使えなくなる)
  router.post(
    '/devices/:id/delete',
    requireJson,
    handle((req, res) => {
      if (!deps.devices.remove(String(req.params.id))) throw new UserError('そのスマホは登録されていません', 404);
      res.json({ ok: true, devices: deps.devices.list() });
    }),
  );

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
