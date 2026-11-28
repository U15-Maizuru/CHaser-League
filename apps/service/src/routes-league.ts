// リーグの画面から使う API (/api/league/*)。ログイン (招待コード) のあとは、署名つきクッキーのセッション。
// ログインなしで使えるのは、ログイン・受付の状態 (/info)・公開申請 (/apply) だけ。

import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import { DAY_MS } from '@league/league';
import type { ApplyService } from './apply.js';
import type { ServiceConfig } from './config.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { ServerLedger } from './server-ledger.js';
import { SESSION_COOKIE, readCookie, type Session, type SessionSigner } from './session.js';

export interface LeagueRouteDeps {
  service: LeagueService;
  ledger: ServerLedger;
  apply: ApplyService;
  signer: SessionSigner;
  config: ServiceConfig;
  now: () => number;
  /** ログインの試行回数の上限 (IP ごと、15分あたり) */
  loginLimit: number;
  /** 公開申請の回数の上限 (IP ごと、15分あたり)。状態の確認は、この 6 倍 */
  applyLimit: number;
}

export function leagueRouter(deps: LeagueRouteDeps): Router {
  const { service, ledger, apply, signer, config } = deps;
  const router = express.Router();
  router.use(express.json({ limit: '256kb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // PWA (Service Worker) や途中の経路に、個人の情報を保存させない
    next();
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.loginLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'ログインの回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });

  // 公開申請は、見知らぬ人が使う入口。申請は少なめ、状態の確認は多めに許す (受付キーは 60 ビットの秘密なので、当てずっぽうは通らない)
  const applyLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.applyLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: '申請の回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });
  const statusLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.applyLimit * 6,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: '確かめる回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });

  // ログインしていなくても使える: 画面が、申請の案内を出すか決めるため
  router.get('/info', (_req, res) => {
    res.json({ ok: true, applyOpen: apply.open });
  });

  router.post(
    '/apply',
    applyLimiter,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { nickname?: unknown; website?: unknown };
      // 人には見えない罠の項目 (website)。ボットが埋めたら、受け付けた振りをして、何も保存しない
      if (typeof body.website === 'string' && body.website !== '') return void res.status(201).json({ ok: true, ...apply.decoyKey() });
      res.status(201).json({ ok: true, ...apply.apply(body.nickname) });
    }),
  );

  router.post(
    '/apply/status',
    statusLimiter,
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, ...apply.status((req.body as { receiptKey?: unknown } | undefined)?.receiptKey) });
    }),
  );

  const sessionOf = (req: Request): Session | null => {
    const s = signer.verify(readCookie(req.headers.cookie, SESSION_COOKIE), deps.now());
    // 失効させたコードのセッションは、その時点で使えなくする
    return s && !ledger.isRevoked(s.serial) ? s : null;
  };
  const auth = (req: Request, res: Response, next: NextFunction): void => {
    const s = sessionOf(req);
    if (!s) return void res.status(401).json({ ok: false, error: 'ログインしてください' });
    res.locals.session = s;
    next();
  };
  const me = (res: Response): Session => res.locals.session as Session;
  /** この人のニックネーム (台帳のラベル)。ログインできた人には、必ずある */
  const nicknameOf = (s: Session): string => ledger.labelOf(s.serial) ?? s.userId;

  router.post(
    '/login',
    loginLimiter,
    requireJson,
    handle((req, res) => {
      const code = (req.body as { code?: unknown } | undefined)?.code;
      if (typeof code !== 'string' || code.length > 64) throw new UserError('招待コードを入れてください');
      const r = ledger.verifyCode(code);
      // 期限切れ・失効は本人に役立つので伝える。形の誤りと、台帳にないコードは区別しない (総当たりの手がかりにしない)
      if (!r.ok) {
        const msg =
          r.reason === 'expired'
            ? '招待コードの期限が切れています'
            : r.reason === 'revoked'
              ? 'この招待コードは使えなくなりました'
              : '招待コードが違います。入力を確かめてください。それでもだめなときは、管理者に伝えてください (サーバー側の都合で、コードが使えなくなっていることもあります)';
        throw new UserError(msg, 401);
      }
      const now = deps.now();
      const exp = Math.min(now + config.sessionDays * DAY_MS, r.expiresAt ?? Number.POSITIVE_INFINITY);
      res.cookie(SESSION_COOKIE, signer.sign({ userId: r.userId, serial: r.serial, exp }), {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.secureCookies,
        path: '/',
        maxAge: exp - now,
      });
      service.touchUser(r.userId);
      res.json({ ok: true, userId: r.userId });
    }),
  );

  router.post('/logout', requireJson, (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', auth, (_req, res) => {
    const s = me(res);
    service.touchUser(s.userId);
    res.json({ ok: true, userId: s.userId, nickname: nicknameOf(s), languages: config.languages, entries: service.entriesOf(s.userId) });
  });

  router.get('/me/entries/:id/source', auth, (req, res) => {
    const sub = service.sourceOf(me(res).userId, String(req.params.id));
    if (!sub) return void res.status(404).json({ ok: false });
    res.json({ ok: true, entryId: sub.entryId, name: sub.name, language: sub.language, source: sub.source, createdAt: sub.createdAt });
  });

  router.post(
    '/submissions',
    auth,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { language?: unknown; source?: unknown };
      const entry = service.submit(me(res).userId, body, nicknameOf(me(res)));
      res.status(201).json({ ok: true, entry });
    }),
  );

  router.get('/ranking', auth, (_req, res) => {
    res.json({ ok: true, ...service.ranking() });
  });

  router.get('/pairs', auth, (req, res) => {
    const s = me(res);
    const mine = req.query.mine === '1' ? new Set(service.entriesOf(s.userId).map((e) => e.id)) : undefined;
    const limit = Number(req.query.limit ?? 50);
    res.json({ ok: true, pairs: service.recentPairs({ ...(mine ? { entryIds: mine } : {}), limit: Number.isFinite(limit) ? limit : 50 }) });
  });

  router.get('/pairs/:id', auth, (req, res) => {
    const p = service.pairDetail(String(req.params.id), me(res).userId);
    if (!p) return void res.status(404).json({ ok: false });
    res.json({ ok: true, pair: p });
  });

  router.get('/status', auth, (_req, res) => {
    res.json({ ok: true, ...service.status() });
  });

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
