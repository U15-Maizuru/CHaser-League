// リーグの画面から使う API (/api/league/*)。ログイン (招待コード) のあとは、署名つきクッキーのセッション。
// ログインなしで使えるのは、ログイン・受付の状態 (/info)・公開申請 (/apply) と、公開しているときのランキングだけ。

import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { ApplyService } from './apply.js';
import type { ServiceConfig } from './config.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { NameRequests } from './name-requests.js';
import type { ServerLedger } from './server-ledger.js';
import { SESSION_COOKIE, readCookie, sessionTerms, type Session, type SessionSigner } from './session.js';

export interface LeagueRouteDeps {
  service: LeagueService;
  ledger: ServerLedger;
  apply: ApplyService;
  nameRequests: NameRequests;
  signer: SessionSigner;
  config: ServiceConfig;
  now: () => number;
  /** ログインの試行回数の上限 (IP ごと、15分あたり) */
  loginLimit: number;
  /** 公開申請の回数の上限 (IP ごと、15分あたり)。状態の確認は、この 6 倍 */
  applyLimit: number;
}

export function leagueRouter(deps: LeagueRouteDeps): Router {
  const { service, ledger, apply, nameRequests, signer, config } = deps;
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

  // ログインしていなくても使える: 画面が、申請の案内・公開ランキングの入口・お知らせを出すため
  router.get('/info', (_req, res) => {
    res.json({ ok: true, publicRanking: service.publicRanking.active, applyOpen: apply.open, notice: service.operations.noticeNow()?.text ?? null });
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
    // 失効させたコードと、「ログアウトさせる」より前のセッションは、その時点で使えなくする
    return s && ledger.isSessionValid(s.serial, s.iat) ? s : null;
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
  /** 画面に出す、この人の名前 (仮ID のままなら、呼び名) */
  const shownNameOf = (s: Session): string => service.displayName(s.userId, nicknameOf(s));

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
            : r.reason === 'temp-expired'
              ? '仮のIDの期限が過ぎています。ニックネームを決めるために、管理者に伝えてください'
              : r.reason === 'revoked'
              ? 'この招待コードは使えなくなりました'
              : '招待コードが違います。入力を確かめてください。それでもだめなときは、管理者に伝えてください (サーバー側の都合で、コードが使えなくなっていることもあります)';
        throw new UserError(msg, 401);
      }
      const now = deps.now();
      // 覚えておく長さは、この人の設定 → グループの設定 → サーバーの既定。共用のパソコン用の「ブラウザを閉じるまで」は、Cookie に期限を付けない
      const terms = sessionTerms(ledger.loginKeepOf(r.serial), config.sessionDays);
      const exp = Math.min(now + terms.ttlMs, r.expiresAt ?? Number.POSITIVE_INFINITY);
      res.cookie(SESSION_COOKIE, signer.sign({ userId: r.userId, serial: r.serial, exp, iat: now }), {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.secureCookies,
        path: '/',
        ...(terms.persistent ? { maxAge: exp - now } : {}),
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
    // グループの中の順位を見られる人 (公開申請のグループと、管理者が「見せない」にしたグループの人は、見られない)
    const group = ledger.rankingGroupOf(s.serial);
    const ranks = service.ranksOf(s.userId, group ?? undefined);
    res.json({
      ok: true,
      userId: s.userId,
      nickname: shownNameOf(s),
      // 仮のニックネーム (仮ID) のまま。名前が決まるまで、ニックネームの代わりに呼び名が出る
      provisional: ledger.isProvisional(s.serial),
      // 出したニックネームの申請 (確認待ち・却下)。なければ null
      nameRequest: nameRequests.stateOf(s.serial),
      languages: config.languages,
      // 順位のついた参加者には、全体の順位 (rank) と、グループの中の順位 (groupRank。見られる人だけ) が付く。順位表にのせていなくても、のせていたら何位か
      entries: service.entriesOf(s.userId).map((e) => ({ ...e, ...ranks.get(e.id) })),
      groupRanking: group !== null,
      // 呼び名と、順位表と名前を見せる範囲 (いま効いているものと、選べるもの)
      profile: service.profileView(s.userId),
    });
  });

  // ニックネームを決める (最初の 1 回) ・付け直す: 申し込む。管理者が承認するまで、いまの名前 (仮IDのままなら、呼び名) のまま。確認待ちの前の申請は、置き換わる
  router.post(
    '/me/nickname',
    auth,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { nickname?: unknown };
      res.json({ ok: true, nameRequest: nameRequests.request(me(res).serial, body.nickname) });
    }),
  );

  // 出した申請を取り下げる (確認待ち・却下の、どちらも消す)
  router.post(
    '/me/nickname/cancel',
    auth,
    requireJson,
    handle((_req, res) => {
      nameRequests.cancel(me(res).serial);
      res.json({ ok: true });
    }),
  );

  // 呼び名の候補 (ほかの人が使っていないもの)
  router.get('/me/codenames', auth, (_req, res) => {
    res.json({ ok: true, candidates: service.profiles.codenameCandidates(me(res).userId) });
  });

  router.post(
    '/me/profile',
    auth,
    requireJson,
    handle((req, res) => {
      // 呼び名・順位表にのせる範囲 (ranking)・ニックネームを見せる範囲 (nickname)。範囲は、グループの上限まで
      const { codename, ranking, nickname } = (req.body ?? {}) as { codename?: unknown; ranking?: unknown; nickname?: unknown };
      res.json({ ok: true, profile: service.setProfile(me(res).userId, { codename, ranking, nickname }) });
    }),
  );

  router.get('/me/entries/:id/source', auth, (req, res) => {
    const sub = service.sourceOf(me(res).userId, String(req.params.id));
    if (!sub) return void res.status(404).json({ ok: false });
    res.json({ ok: true, entryId: sub.entryId, name: service.displayName(me(res).userId, sub.name), language: sub.language, source: sub.source, createdAt: sub.createdAt });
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

  // ランキングは、管理アプリで公開している間だけ、ログインしていなくても見られる。
  // のる人と名前は、見る人で決まる (本人が選んだ範囲。core.ts の ranking と nameFor)
  const rankingAuth = (req: Request, res: Response, next: NextFunction): void => (service.publicRanking.active ? next() : auth(req, res, next));
  // ?scope=group: ログインしている人の、自分のグループの中の順位 (グループは外から選ばせない。グループの名前は返さない)
  router.get('/ranking', rankingAuth, (req, res) => {
    const s = sessionOf(req);
    if (req.query.scope === 'group') {
      if (!s) return void res.status(401).json({ ok: false, error: 'ログインしてください' });
      const group = ledger.rankingGroupOf(s.serial);
      if (group === null) return void res.status(403).json({ ok: false, error: 'グループの中の順位は、見られません' });
      return void res.json({ ok: true, ...service.ranking({ viewer: service.viewerOf(s.userId), group }) });
    }
    res.json({ ok: true, ...service.ranking({ viewer: s ? service.viewerOf(s.userId) : { kind: 'public' } }) });
  });

  router.get('/pairs', auth, (req, res) => {
    const s = me(res);
    const mine = req.query.mine === '1' ? new Set(service.entriesOf(s.userId).map((e) => e.id)) : undefined;
    const limit = Number(req.query.limit ?? 50);
    res.json({ ok: true, pairs: service.recentPairs(service.viewerOf(s.userId), { ...(mine ? { entryIds: mine } : {}), limit: Number.isFinite(limit) ? limit : 50 }) });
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
