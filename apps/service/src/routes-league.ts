// リーグの画面から使う API (/api/league/*)。ログイン (参加コード) か、一般参加 (/join) のあとは、署名つきクッキーのセッション。
// ログインなしで使えるのは、ログイン・受付の状態 (/info)・一般参加 (/join) と、公開しているときのランキングだけ。

import { randomBytes } from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { ServiceConfig } from './config.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { JoinService } from './join.js';
import type { NameRequests } from './name-requests.js';
import type { ServerLedger } from './server-ledger.js';
import { SESSION_COOKIE, readCookie, sessionTerms, type Session, type SessionSigner } from './session.js';

const DECOY_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 罠の項目を埋めたボットに返す、それらしい参加コード (使えない) */
const decoyCode = (): string => {
  const c = Array.from(randomBytes(10), (b) => DECOY_CHARS[b & 31]).join('');
  return `${c.slice(0, 5)}-${c.slice(5)}`;
};

export interface LeagueRouteDeps {
  service: LeagueService;
  ledger: ServerLedger;
  join: JoinService;
  nameRequests: NameRequests;
  signer: SessionSigner;
  config: ServiceConfig;
  now: () => number;
  /** ログインの試行回数の上限 (IP ごと、15分あたり) */
  loginLimit: number;
  /**
   * 一般参加の回数の上限 (IP ごと、1 時間あたり)。機械的な連打を止めるだけの、ゆるい値にする
   * (学校などでは、教室の全員が同じ IP に見える。人数の上限は、全体の 1 日の上限で決める)
   */
  joinLimit: number;
}

export function leagueRouter(deps: LeagueRouteDeps): Router {
  const { service, ledger, join, nameRequests, signer, config } = deps;
  const router = express.Router();
  router.use(express.json({ limit: '256kb' }));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // PWA (Service Worker) や途中の経路に、個人の情報を保存させない
    next();
  });

  // ログインの回数制限は、失敗だけを数える。学校などでは、教室の全員が同じ出口 (NAT・プロキシ) を通り、サーバーには同じ IP に見えるので、
  // 成功も数えると、クラスの途中から入れなくなる。コードは 10 文字で、当てずっぽうでは通らないので、総当たりは失敗の回数で止めれば足りる
  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.loginLimit,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'ログインの回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });

  // 一般参加の連打止め。人数の上限は、全体の 1 日の上限 (join.ts) で決める
  const joinLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: deps.joinLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: '参加の回数が多すぎます。しばらく待ってから、もう一度ためしてください' },
  });

  // ログインしていなくても使える: 画面が、「参加する」・公開ランキングの入口・お知らせ・にぎわい (人数と試合の数)・
  // 「保護者・先生の方へ」の連絡先 (contact。決めていなければ null) を出すため
  router.get('/info', (_req, res) => {
    res.json({
      ok: true,
      publicRanking: service.publicRanking.active,
      joinOpen: join.open,
      notice: service.operations.noticeNow()?.text ?? null,
      activity: service.activity(),
      contact: service.operations.contact(),
      // 受け付ける言語 (ログインの前にわかるように。「作る」の Python の画面から、一般参加で入る前に確かめる)
      languages: config.languages,
    });
  });

  /** ログインのクッキーを渡す。覚えておく長さは、この人の設定 → グループの設定 → サーバーの既定。共用のパソコン用の「ブラウザを閉じるまで」は、Cookie に期限を付けない */
  const startSession = (res: Response, who: { serial: number; userId: string; expiresAt: number | null }): void => {
    const now = deps.now();
    const terms = sessionTerms(ledger.loginKeepOf(who.serial), config.sessionDays);
    const exp = Math.min(now + terms.ttlMs, who.expiresAt ?? Number.POSITIVE_INFINITY);
    res.cookie(SESSION_COOKIE, signer.sign({ userId: who.userId, serial: who.serial, exp, iat: now }), {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      path: '/',
      ...(terms.persistent ? { maxAge: exp - now } : {}),
    });
    service.touchUser(who.userId);
  };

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
  const shownNameOf = (s: Session): string => service.names.displayName(s.userId, nicknameOf(s));

  router.post(
    '/login',
    loginLimiter,
    requireJson,
    handle((req, res) => {
      const code = (req.body as { code?: unknown } | undefined)?.code;
      if (typeof code !== 'string' || code.length > 64) throw new UserError('参加コードを入れてください');
      const r = ledger.verifyCode(code);
      // 期限切れ・失効は本人に役立つので伝える。形の誤りと、台帳にないコードは区別しない (総当たりの手がかりにしない)
      if (!r.ok) {
        const msg =
          r.reason === 'expired'
            ? '参加コードの期限が切れています'
            : r.reason === 'temp-expired'
              ? '仮のIDの期限が過ぎています。ニックネームを決めるために、管理者に伝えてください'
              : r.reason === 'revoked'
                ? 'この参加コードは使えなくなりました'
                : '参加コードが違います。入力を確かめてください。それでもだめなときは、管理者に伝えてください (サーバー側の都合で、コードが使えなくなっていることもあります)';
        throw new UserError(msg, 401);
      }
      ledger.recordLogin(r.serial); // 最後にログインした日 (主催者の画面で「入れているか」を見る。日付だけ)
      startSession(res, r);
      res.json({ ok: true, userId: r.userId });
    }),
  );

  // 一般参加: 呼び名の仮ID を作って、そのままログインする。参加コードは、別の端末で続けるときのために、本人に 1 回見せる
  router.post(
    '/join',
    joinLimiter,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { website?: unknown };
      // 人には見えない罠の項目 (website)。ボットが埋めたら、参加した振りをして、何も作らない
      if (typeof body.website === 'string' && body.website !== '') return void res.status(201).json({ ok: true, code: decoyCode() });
      const j = join.join();
      startSession(res, j);
      res.status(201).json({ ok: true, code: j.code, expiresAt: j.expiresAt });
    }),
  );

  router.post('/logout', requireJson, (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', auth, (_req, res) => {
    const s = me(res);
    service.touchUser(s.userId);
    // グループの中の順位を見られる人 (一般参加のグループと、管理者が「見せない」にしたグループの人は、見られない)
    const group = ledger.rankingGroupOf(s.serial);
    const ranks = service.ranksOf(s.userId, group ?? undefined);
    res.json({
      ok: true,
      userId: s.userId,
      nickname: shownNameOf(s),
      // 仮のニックネーム (仮ID) のまま。名前が決まるまで、ニックネームの代わりに呼び名が出る
      provisional: ledger.isProvisional(s.serial),
      // 出したニックネームの申請 (承認待ち・却下)。なければ null
      nameRequest: nameRequests.stateOf(s.serial),
      languages: config.languages,
      // 順位のついた参加者には、全体の順位 (rank) と、グループの中の順位 (groupRank。見られる人だけ) が付く。順位表にのせていなくても、のせていたら何位か
      entries: service.entriesOf(s.userId).map((e) => ({ ...e, ...ranks.get(e.id) })),
      // 持てる代表の候補の数 (0 なら、候補は出せない。グループ・個人の設定)
      candidateLimit: service.candidateLimitOf(s.userId),
      // 代表と候補 (やめていないもの) の、組み込みの AI ごとの成績 (entryId → 成績。同じ相手で比べるため)
      anchorRecords: service.anchorRecordsOf(s.userId),
      groupRanking: group !== null,
      // 許可待ち (管理者が確かめるまで、組み込みの AI とだけ対戦する)。理由は本人に見せない
      underReview: ledger.isUnderReview(s.serial),
      // 強い警告で、試合を止めている (管理者の許可を待つ)。理由は本人に見せない
      stopped: ledger.isStopped(s.serial),
      // ニックネームを申し込めるか (一般参加の人などは、呼び名だけ)
      nicknameAllowed: ledger.nicknameAllowed(s.serial),
      // 呼び名と、順位表と名前を見せる範囲 (いま効いているものと、選べるもの)
      profile: service.names.profileView(s.userId),
    });
  });

  // ニックネームを決める (最初の 1 回) ・付け直す: 申し込む。管理者が承認するまで、いまの名前 (仮IDのままなら、呼び名) のまま。承認待ちの前の申請は、置き換わる
  router.post(
    '/me/nickname',
    auth,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { nickname?: unknown };
      res.json({ ok: true, nameRequest: nameRequests.request(me(res).serial, body.nickname) });
    }),
  );

  // 自分の参加コード (別の端末で続けるときに使う)。ログインしている本人にだけ、もう一度見せる
  // (ログインしている人は、この画面で何でもできるので、コードを見せても、新しくできることは増えない)
  router.get(
    '/me/code',
    auth,
    handle((_req, res) => {
      const entry = ledger.entry(me(res).serial);
      if (!entry || entry.revokedAt !== undefined) throw new UserError('ログインしなおしてください', 401);
      res.json({ ok: true, code: ledger.code(entry) });
    }),
  );

  // 出した申請を取り下げる (承認待ち・却下の、どちらも消す)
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
      res.json({ ok: true, profile: service.names.setProfile(me(res).userId, { codename, ranking, nickname }) });
    }),
  );

  router.get('/me/entries/:id/source', auth, (req, res) => {
    const sub = service.sourceOf(me(res).userId, String(req.params.id));
    if (!sub) return void res.status(404).json({ ok: false });
    res.json({ ok: true, entryId: sub.entryId, name: service.names.displayName(me(res).userId, sub.name), language: sub.language, source: sub.source, createdAt: sub.createdAt });
  });

  router.post(
    '/submissions',
    auth,
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { language?: unknown; source?: unknown; candidate?: unknown };
      const entry = service.submit(me(res).userId, body, nicknameOf(me(res)), { candidate: body.candidate === true });
      res.status(201).json({ ok: true, entry });
    }),
  );

  // 代表の候補を、代表にする (候補のプログラムが、代表の新しい版になる)
  router.post(
    '/me/candidates/:id/promote',
    auth,
    requireJson,
    handle((req, res) => {
      const entry = service.promoteCandidate(me(res).userId, String(req.params.id), nicknameOf(me(res)));
      res.json({ ok: true, entry });
    }),
  );

  // 代表の候補をやめる (プログラムは消える。成績と試合の記録は残る)
  router.post(
    '/me/candidates/:id/withdraw',
    auth,
    requireJson,
    handle((req, res) => {
      service.withdrawCandidate(me(res).userId, String(req.params.id));
      res.json({ ok: true });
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
      return void res.json({ ok: true, ...service.ranking({ viewer: service.names.viewerOf(s.userId), group }) });
    }
    res.json({ ok: true, ...service.ranking({ viewer: s ? service.names.viewerOf(s.userId) : { kind: 'public' } }) });
  });

  router.get('/pairs', auth, (req, res) => {
    const s = me(res);
    const mine = req.query.mine === '1' ? new Set(service.entriesOf(s.userId).map((e) => e.id)) : undefined;
    const limit = Number(req.query.limit ?? 50);
    res.json({ ok: true, pairs: service.recentPairs(service.names.viewerOf(s.userId), { ...(mine ? { entryIds: mine } : {}), limit: Number.isFinite(limit) ? limit : 50 }) });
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
