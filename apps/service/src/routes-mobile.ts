// スマホの管理画面用の API (/api/mobile/*)。登録 (ペアリング) したスマホのクッキーで使う。
//
// ここにある操作だけが、スマホからできる (許可リスト)。バックアップの取得・復元、コードの再表示・失効・発行、代理エントリーなどは、
// そもそも置かない (PC の管理アプリだけ)。管理の合言葉は、スマホに渡さない。
//
//   POST /pair                         ペアリングのコードと引き換えに、このスマホの資格 (クッキー) を受け取る
//   GET  /me                           登録の確認 (端末の名前・通知の鍵)
//   POST /logout                       このスマホの登録を解除する
//   GET  /status                       状況 (確認待ちの件数・実行プログラム・負荷・一時停止) とお知らせ
//   POST /pause                        試合の一時停止・再開
//   POST /notice                       お知らせを出す・消す
//   GET  /reviews                      許可待ちの人 (組み込みの AI とだけ対戦している人) と、プログラムの印
//   GET  /reviews/:serial/source       いまのプログラムの中身
//   POST /reviews/:serial/ok|hold      対戦を許可する (ほかの参加者とも対戦する)・対戦の許可を取り消す
//   GET  /name-requests                本人が出した、ニックネームの申請の一覧 (承認待ち)
//   POST /name-requests/:serial/approve|reject  承認・却下
//   POST /name-requests/approve-all    警告のない申請を、まとめて承認
//   GET  /participants                 参加者の一覧
//   POST /participants/:userId/excluded  対戦とランキングから外す・戻す
//   GET  /ranking                      順位表
//   POST /push/subscribe|unsubscribe|test  通知

import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { AdminStatus } from '@league/invite';
import { DEVICE_COOKIE, type DeviceRegistry } from './devices.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { NameRequests } from './name-requests.js';
import type { JoinService } from './join.js';
import type { ParticipantAdmin } from './participants.js';
import type { ReviewAdmin } from './reviews.js';
import type { MobileNotifier, PushSender } from './push.js';
import { readCookie } from './session.js';
import type { DeviceRecord } from './store.js';

export interface MobileRouteDeps {
  devices: DeviceRegistry;
  join: JoinService;
  reviews: ReviewAdmin;
  service: LeagueService;
  participants: ParticipantAdmin;
  nameRequests: NameRequests;
  status: () => AdminStatus;
  sender: PushSender;
  notifier: MobileNotifier;
  /** https のときだけ送るクッキーにする (本番) */
  secureCookies: boolean;
  /** ペアリングの試行の上限 (15 分・IP ごと) */
  pairLimit: number;
}

/** クッキーの有効期間。使うたびに延ばす */
const COOKIE_DAYS = 180;

/** 認証を通った要求に付ける、端末 */
type Authed = Request & { device: DeviceRecord };

const PUSH_FIELD_MAX = 600;

/** ブラウザが渡す通知の購読を確かめる (https の宛先と、2 つの鍵) */
export function parseSubscription(raw: unknown): NonNullable<DeviceRecord['push']> {
  const s = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const bad = (): never => {
    throw new UserError('通知の登録の形が正しくありません');
  };
  if (typeof s.endpoint !== 'string' || s.endpoint.length > 1000) return bad();
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return bad();
  }
  if (url.protocol !== 'https:') return bad();
  const { p256dh, auth } = s.keys ?? {};
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !p256dh || !auth || p256dh.length > PUSH_FIELD_MAX || auth.length > PUSH_FIELD_MAX) return bad();
  return { endpoint: s.endpoint, keys: { p256dh, auth } };
}

export function mobileRouter(deps: MobileRouteDeps): Router {
  const { devices, reviews, service, participants, nameRequests } = deps;
  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // 途中の経路や Service Worker に、管理の情報を保存させない
    next();
  });

  const setCookie = (res: Response, value: string): void => {
    res.cookie(DEVICE_COOKIE, value, {
      httpOnly: true,
      sameSite: 'strict', // ほかのサイトからの要求には、付かない
      secure: deps.secureCookies,
      maxAge: COOKIE_DAYS * 86_400_000,
      path: '/api/mobile',
    });
  };

  const pairLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.pairLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: '登録の回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });

  router.post(
    '/pair',
    pairLimiter,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { code?: unknown; name?: unknown };
      const r = devices.pair(body.code, body.name);
      setCookie(res, r.cookie);
      console.log(`[league] スマホ「${r.device.name}」(${r.device.id}) を登録しました`);
      res.status(201).json({ ok: true, device: { id: r.device.id, name: r.device.name }, vapidPublicKey: deps.sender.publicKey });
    }),
  );

  // ここから先は、登録したスマホだけ
  router.use((req: Request, res: Response, next: NextFunction) => {
    const device = devices.authenticate(readCookie(req.headers.cookie, DEVICE_COOKIE));
    if (!device) return void res.status(401).json({ ok: false, error: 'このスマホは未登録です' });
    if (device.heldAfterRestore !== undefined) {
      return void res.status(403).json({ ok: false, error: 'サーバーのデータをバックアップから戻したので、このスマホを止めています。PC の管理アプリの「サーバー」→「接続と端末」で、再開してください' });
    }
    (req as Authed).device = device;
    next();
  });
  const who = (req: Request): DeviceRecord => (req as Authed).device;

  router.get('/me', (req, res) => {
    const d = who(req);
    // 使うたびに、クッキーの期限を延ばす (値は同じ)
    const value = readCookie(req.headers.cookie, DEVICE_COOKIE);
    if (value) setCookie(res, value);
    res.json({ ok: true, device: { id: d.id, name: d.name }, pushEnabled: d.push !== undefined, vapidPublicKey: deps.sender.publicKey, now: deps.status().now });
  });

  router.post(
    '/logout',
    requireJson,
    handle((req, res) => {
      const d = who(req);
      devices.remove(d.id);
      res.clearCookie(DEVICE_COOKIE, { path: '/api/mobile' });
      console.log(`[league] スマホ「${d.name}」(${d.id}) が、自分で登録を解除しました`);
      res.json({ ok: true });
    }),
  );

  const statusBody = () => ({ ok: true as const, status: deps.status(), notice: service.operations.noticeNow() });
  router.get('/status', (_req, res) => {
    res.json(statusBody());
  });

  router.post(
    '/pause',
    requireJson,
    handle((req, res) => {
      const paused = (req.body as { paused?: unknown } | undefined)?.paused;
      if (typeof paused !== 'boolean') throw new UserError('一時停止するかどうかの指定が正しくありません');
      service.operations.setPaused(paused);
      devices.record(who(req), paused ? 'pause' : 'resume');
      res.json(statusBody());
    }),
  );

  router.post(
    '/notice',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { text?: unknown; hours?: unknown };
      service.operations.setNotice(body.text, body.hours);
      const cleared = service.operations.noticeNow() === null;
      devices.record(who(req), cleared ? 'notice-clear' : 'notice-set');
      res.json(statusBody());
    }),
  );

  // 許可待ちの人。許可は、PC の管理アプリと同じ (プログラムの中身も、ここで読める)
  router.get('/reviews', (_req, res) => {
    res.json({ ok: true, reviews: reviews.list() });
  });

  router.get(
    '/reviews/:serial/source',
    handle((req, res) => {
      res.json({ ok: true, program: reviews.source(req.params.serial, req.query.entry) });
    }),
  );

  for (const action of ['ok', 'hold'] as const) {
    router.post(
      `/reviews/:serial/${action}`,
      requireJson,
      handle((req, res) => {
        reviews[action](req.params.serial);
        devices.record(who(req), action === 'ok' ? 'review-ok' : 'review-hold', String(req.params.serial));
        res.json({ ok: true });
      }),
    );
  }

  // 本人が出した、ニックネームの申請 (承認・却下・警告のないものをまとめて承認)。直して承認は、PC の管理アプリだけ
  router.get('/name-requests', (_req, res) => {
    res.json({ ok: true, requests: nameRequests.list() });
  });

  router.post(
    '/name-requests/approve-all',
    requireJson,
    handle((req, res) => {
      const result = nameRequests.approveAll((req.body as { serials?: unknown } | undefined)?.serials);
      devices.record(who(req), 'name-approve-all', `${result.approved} 件`);
      res.json({ ok: true, ...result });
    }),
  );

  router.post(
    '/name-requests/:serial/approve',
    requireJson,
    handle((req, res) => {
      nameRequests.approve(Number(req.params.serial));
      devices.record(who(req), 'name-approve', String(req.params.serial));
      res.json({ ok: true, requests: nameRequests.list() });
    }),
  );

  router.post(
    '/name-requests/:serial/reject',
    requireJson,
    handle((req, res) => {
      nameRequests.reject(Number(req.params.serial), (req.body as { reason?: unknown } | undefined)?.reason);
      devices.record(who(req), 'name-reject', String(req.params.serial));
      res.json({ ok: true, requests: nameRequests.list() });
    }),
  );

  router.get('/participants', (_req, res) => {
    res.json({ ok: true, participants: participants.list() });
  });

  router.post(
    '/participants/:userId/excluded',
    requireJson,
    handle((req, res) => {
      const body = req.body as { excluded?: unknown; note?: unknown; message?: unknown } | undefined;
      const excluded = body?.excluded;
      participants.setExcluded(String(req.params.userId), excluded, body?.note, body?.message);
      devices.record(who(req), excluded === true ? 'participant-exclude' : 'participant-restore', String(req.params.userId));
      res.json({ ok: true, participants: participants.list() });
    }),
  );

  router.get('/ranking', (_req, res) => {
    res.json({ ok: true, ...service.ranking() });
  });

  router.post(
    '/push/subscribe',
    requireJson,
    handle((req, res) => {
      devices.setPush(who(req).id, parseSubscription((req.body as { subscription?: unknown } | undefined)?.subscription));
      res.json({ ok: true });
    }),
  );

  router.post(
    '/push/unsubscribe',
    requireJson,
    handle((req, res) => {
      devices.setPush(who(req).id, null);
      res.json({ ok: true });
    }),
  );

  // 試しの通知 (送った結果を返す)。非同期なので、handle は使わない
  router.post('/push/test', requireJson, (req, res, next) => {
    deps.notifier.sendTest(who(req).id).then((result) => res.json({ ok: result === 'ok', result }), next);
  });

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
