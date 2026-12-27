// 管理 API (/api/admin/*) のうち、運営のもの: 状況・リーグの設定・保守プログラム・順位表・お知らせと連絡先・管理に使うスマホ

import type { Router } from 'express';
import { PUBLIC_APPLY_GROUP } from '@league/invite';
import { buildLeagueSettings } from './admin-views.js';
import { ACTIVE_DAYS_MAX, type Viewer } from './core.js';
import { MAX_DEVICES } from './devices.js';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { AdminRouteDeps } from './routes-admin.js';
import { Operations, TimedSwitch } from './runtime-settings.js';
import { groupId } from './routes-admin-people.js';

export function registerOperationRoutes(router: Router, deps: AdminRouteDeps): void {
  const { join, service, ledger, agent, devices } = deps;
  const leagueSettings = () => buildLeagueSettings(service, join);

  // 管理アプリのホームと、確認待ちの件数・実行プログラムの定期確認に使う
  router.get('/status', (_req, res) => {
    res.json({ ok: true, ...deps.status() });
  });

  // リーグの設定 (対戦から外すまでの日数・一時停止・お知らせ・ランキングの公開・参加の受付)。変えた値は保存されて、再起動しても残る
  router.get('/settings', (_req, res) => {
    res.json({ ok: true, ...leagueSettings() });
  });

  router.post(
    '/settings',
    requireJson,
    handle((req, res) => {
      // 渡された設定だけ変える。どれかが正しくなければ、何も変えない (先に全部確かめる)
      const body = (req.body ?? {}) as { activeWithinDays?: unknown; paused?: unknown; matchPc?: unknown; anchorsEnabled?: unknown; publicRankingHours?: unknown; joinHours?: unknown; resumeJoin?: unknown };
      const { activeWithinDays: days, paused, matchPc, anchorsEnabled, publicRankingHours, joinHours, resumeJoin } = body;
      if (days === undefined && paused === undefined && matchPc === undefined && anchorsEnabled === undefined && publicRankingHours === undefined && joinHours === undefined && resumeJoin === undefined) {
        throw new UserError('変える設定がありません');
      }
      if (resumeJoin !== undefined && resumeJoin !== true) throw new UserError('一般参加の再開の指定が正しくありません');
      if (paused !== undefined && typeof paused !== 'boolean') throw new UserError('一時停止するかどうかの指定が正しくありません');
      if (anchorsEnabled !== undefined && typeof anchorsEnabled !== 'boolean') throw new UserError('組み込みの AI を使うかどうかの指定が正しくありません');
      if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > ACTIVE_DAYS_MAX)) {
        throw new UserError(`対戦から外すまでの日数は、1〜${ACTIVE_DAYS_MAX} の整数にしてください`);
      }
      const pc = matchPc === undefined ? undefined : Operations.checkMatchPc(matchPc);
      const publicHours = publicRankingHours === undefined ? undefined : TimedSwitch.checkHours(publicRankingHours, 'ランキングを公開する');
      if (joinHours !== undefined) TimedSwitch.checkHours(joinHours, '参加を受け付ける');
      if (days !== undefined) service.setActiveWithinDays(days);
      if (paused !== undefined) service.operations.setPaused(paused);
      if (pc !== undefined) service.operations.setMatchPc(pc);
      if (anchorsEnabled !== undefined) service.anchors.setEnabled(anchorsEnabled);
      if (publicHours !== undefined) service.publicRanking.setHours(publicHours);
      if (joinHours !== undefined) join.setOpenHours(joinHours);
      if (resumeJoin === true) join.resumeAfterWarning();
      res.json({ ok: true, ...leagueSettings() });
    }),
  );

  // 保守プログラム (常設の PC) からの報告 (定期的に届く)。返事に、「このバックアップで戻して」の依頼が入る
  router.post(
    '/agent/report',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...agent.report(req.body) });
    }),
  );

  // 管理アプリが見る、保守プログラムの状態 (バックアップの一覧・知らせ)。まだ報告がなければ null
  router.get('/agent', (_req, res) => {
    res.json({ ok: true, agent: agent.current() });
  });

  // 保守プログラムの置き場のバックアップで、戻してほしいと頼む。保守プログラムが、次の報告のときに受け取って、戻す
  router.post(
    '/agent/restore-request',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, request: agent.requestRestore((req.body as { name?: unknown } | undefined)?.name) });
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

  // 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (まるごと置き換える。全部空なら消す)
  router.post(
    '/contact',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { operator?: unknown; email?: unknown; formUrl?: unknown };
      service.operations.setContact({ operator: body.operator, email: body.email, formUrl: body.formUrl });
      res.json({ ok: true, ...leagueSettings() });
    }),
  );

  // ---- 管理に使うスマホの登録 (PC の管理アプリから)
  // ペアリングのコードを出す (1 回きり・10 分)。スマホは、これと引き換えに、自分だけの資格を受け取る
  router.post(
    '/devices/pair-code',
    requireJson,
    handle((_req, res) => {
      res.status(201).json({ ok: true, ...devices.createPairCode() });
    }),
  );

  // 登録したスマホの一覧と、最近の操作の記録
  router.get('/devices', (_req, res) => {
    res.json({ ok: true, devices: devices.list(), audit: devices.recent(50), max: MAX_DEVICES });
  });

  // スマホの登録を解除する (そのスマホの資格は、すぐに使えなくなる)
  router.post(
    '/devices/:id/delete',
    requireJson,
    handle((req, res) => {
      if (!devices.remove(String(req.params.id))) throw new UserError('そのスマホは登録されていません', 404);
      res.json({ ok: true, devices: devices.list() });
    }),
  );

  // バックアップから戻したあとに止めていたスマホを、再開する (管理者が、残してよいスマホか見直したあと)
  router.post(
    '/devices/:id/resume',
    requireJson,
    handle((req, res) => {
      if (!devices.resume(String(req.params.id))) throw new UserError('そのスマホは登録されていません', 404);
      res.json({ ok: true, devices: devices.list() });
    }),
  );
}
