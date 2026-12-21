// 主催者の API (/api/organizer/*)。主催者の画面 (apps/organize-web、/organize) から使う。仕様: docs/league/organizer.md。
//
// 守り (計画 6.2):
//   - ログインの証しは、クッキーを使わず、Authorization: Bearer で受け取る (画面はメモリの中だけに持つ)。
//     同じサイトのほかのページのスクリプトが呼んでも、証しが付かないので通らない
//   - 書き換えは JSON だけ。送り元 (Origin) が、このサイトでなければ断る
//   - 応答は Cache-Control: no-store (一覧やコードを、途中の経路やブラウザに残さない)
//   - コードを出す・発行する・一時コードを出す・パスキーを消す は、その場で確かめ直す (5 分続けて効く)
//   - 主催者コード・一時コード・パスキーのログインの入口は、失敗の回数で絞る
//   - パスキーは端末ごとに作る (ほかの端末は、ログインしている端末で出した一時コードで足す)
//   - 担当の中か (ほかのグループの人・グループ) は、organizer-ops.ts が操作のたびに確かめる
//
//   POST /register/options|verify   主催者コードで、最初のパスキーを登録する (ログインもする)
//   POST /login/options|verify      パスキーでログインする
//   POST /device/options|verify     一時コードで、この端末にパスキーを作る (ログインもする)
//   POST /device/login              一時コードで、パスキーを作らずに、この場だけ入る (共用の端末)
//   ここから先は、ログインの証しが要る:
//   GET  /me                        自分の情報・担当のグループ
//   POST /logout
//   POST /step-up/options|verify    その場の確かめ直し (パスキー)
//   POST /step-up/code              その場の確かめ直し (一時コード。この場だけ入った端末から)
//   POST /device-code               一時コードを出す (確かめ直しが要る。10 分・1 回きり)
//   POST /passkeys/:id/delete       パスキーを消す (確かめ直しが要る)
//   POST /groups                    新しい講座 (グループ) を作る
//   POST /groups/:id                名前と設定を変える
//   POST /groups/:id/delete         メンバーのいないグループを消す
//   POST /groups/:id/logout         グループの全員をログアウトさせる
//   GET  /people?group=ID           担当のグループの人
//   POST /issue                     発行 (確かめ直しが要る。応答にコードが入る)
//   GET  /codes/:serial             コードをもう一度見る (確かめ直しが要る)
//   POST /cards                     参加カードの印刷に使うコード (確かめ直しが要る)
//   POST /people/extend|stop|unstop|logout|login-keep|candidates|move
//   POST /names/:serial/approve|reject   ニックネームの申請
//   POST /people/:serial/rename     ニックネームの付け直し
//   GET  /ranking?group=ID          掲示用の順位表
//   GET  /pairs?group=ID・/pairs/:id 対戦の記録 (盤面だけ)
//   POST /push/subscribe|unsubscribe 通知

import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import { requireJson } from './http.js';
import type { OrganizerOps } from './organizer-ops.js';
import { MAX_PASSKEYS, cleanName, type ChallengeRecord, type OrganizerRecord, type OrganizerRegistry, type PasskeyRecord } from './organizers.js';
import type { PushPayload } from './push.js';
import { passkeyKindOf } from './passkey-kinds.js';
import { parseSubscription } from './routes-mobile.js';

/** 管理者・主催者への知らせ (push.ts。主催者の通知は organizer-notifier.ts) */
export interface OrganizerEvents {
  /** 管理者のスマホへ */
  notifyAdmins(payload: PushPayload, urgent: boolean): void;
  /** 担当のグループが変わった・承認待ちができた など、主催者の通知の判定をし直す */
  changed?(): void;
}

export interface OrganizerRouteDeps {
  registry: OrganizerRegistry;
  ops: OrganizerOps;
  config: ServiceConfig;
  events: OrganizerEvents;
  vapidPublicKey: () => string;
  /** 入口の失敗の回数の上限 (15 分、IP ごと) */
  loginLimit: number;
}

type Authed = Request & { organizer: OrganizerRecord; stepUp: boolean; viaCode: boolean; sessionKey: string };
type AsyncHandler = (req: Request, res: Response) => void | Promise<void>;

const RP_NAME = 'CHaser League (主催者)';
const PASSKEY_NAME_MAX = 30;

/** UserError を JSON にする (非同期の処理も受ける) */
function handle(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch((e: unknown) => {
        if (e instanceof UserError) return void res.status(e.status).json({ ok: false, error: e.message });
        next(e);
      });
  };
}

/** clientDataJSON から challenge を取り出す (どの確かめへの答えかを、サーバーの控えで引くため) */
function challengeOf(response: unknown): string | undefined {
  const r = response as { response?: { clientDataJSON?: unknown } } | null;
  const raw = r?.response?.clientDataJSON;
  if (typeof raw !== 'string' || raw.length > 4000) return undefined;
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { challenge?: unknown };
    return typeof c.challenge === 'string' ? c.challenge : undefined;
  } catch {
    return undefined;
  }
}

export function organizerRouter(deps: OrganizerRouteDeps): Router {
  const { registry, ops, events } = deps;
  const router = express.Router();

  /** このサイトの起点 (https://ホスト)。パスキーの確かめと、送り元の確かめに使う */
  const originOf = (req: Request): string => deps.config.publicOrigin ?? `${req.protocol}://${req.get('host') ?? ''}`;
  const rpIdOf = (req: Request): string => new URL(originOf(req)).hostname;

  router.use(express.json({ limit: '64kb' }));
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // 書き換えは、JSON で、このサイトから送られたものだけ
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.headers.origin !== originOf(req)) return void res.status(403).json({ ok: false, error: 'このページから操作してください' });
      return requireJson(req, res, next);
    }
    next();
  });

  // 入口 (主催者コード・パスキーのログイン) の連打止め。失敗だけを数える
  const entryLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: deps.loginLimit,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: '失敗が続いたので、しばらく受け付けません。15 分ほど待ってから、もう一度試してください' },
  });

  const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

  /** 名前を書かなかったときは、保存場所の名前 (わからなければ「パスキー」) */
  const passkeyFrom = ({ credential: info, aaguid }: { credential: { id: string; publicKey: Uint8Array; counter: number; transports?: string[] }; aaguid: string }, name: unknown): PasskeyRecord => {
    const t = Date.now();
    return {
      id: info.id,
      publicKey: Buffer.from(info.publicKey).toString('base64url'),
      counter: info.counter,
      ...(info.transports ? { transports: info.transports } : {}),
      ...(aaguid ? { aaguid } : {}),
      name: typeof name === 'string' && name.trim() ? cleanName(name, PASSKEY_NAME_MAX, 'パスキーの名前') : (passkeyKindOf(aaguid) ?? 'パスキー'),
      createdAt: t,
      lastUsedAt: t,
    };
  };

  /**
   * 登録の設定。パスキーは、いま操作している端末に作る (hints: client-device。ほかの端末は一時コードで足すので、
   * スマホの QR やセキュリティキーには誘わない)。同じ鍵には二重に作らない
   */
  const registrationOptions = (req: Request, o: OrganizerRecord) =>
    generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: rpIdOf(req),
      userName: o.name,
      userDisplayName: o.name,
      userID: Buffer.from(o.userHandle, 'base64url'),
      attestationType: 'none',
      excludeCredentials: o.passkeys.map((p) => ({ id: p.id, ...(p.transports ? { transports: p.transports } : {}) })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      preferredAuthenticatorType: 'localDevice',
    });

  /** 登録の答えを確かめる。確かめた資格を返す */
  const verifyRegistration = async (req: Request, rec: ChallengeRecord, challenge: string) => {
    let r;
    try {
      r = await verifyRegistrationResponse({
        response: body(req).response as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: originOf(req),
        expectedRPID: rpIdOf(req),
        requireUserVerification: true,
      });
    } catch {
      throw new UserError('パスキーを確かめられませんでした。もう一度試してください', 400);
    }
    if (!r.verified) throw new UserError('パスキーを確かめられませんでした。もう一度試してください', 400);
    void rec;
    return { credential: r.registrationInfo.credential, aaguid: r.registrationInfo.aaguid };
  };

  /** ログイン・確かめ直しの答えを確かめる。主催者を返す */
  const verifyAuthentication = async (req: Request, expectOrganizer: string | null): Promise<{ organizer: OrganizerRecord; rec: ChallengeRecord }> => {
    const response = body(req).response as AuthenticationResponseJSON | undefined;
    const challenge = challengeOf(response);
    const rec = registry.takeChallenge(challenge);
    const fail = new UserError('パスキーを確かめられませんでした。もう一度試してください', 401);
    if (!rec || !challenge || !response || typeof response.id !== 'string') throw fail;
    const found = registry.findPasskey(response.id);
    if (!found || (expectOrganizer !== null && found.organizer.id !== expectOrganizer)) throw fail;
    let r;
    try {
      r = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: originOf(req),
        expectedRPID: rpIdOf(req),
        credential: { id: found.passkey.id, publicKey: Buffer.from(found.passkey.publicKey, 'base64url'), counter: found.passkey.counter, ...(found.passkey.transports ? { transports: found.passkey.transports } : {}) },
        requireUserVerification: true,
      });
    } catch {
      throw fail;
    }
    if (!r.verified) throw fail;
    registry.touchPasskey(found.organizer.id, found.passkey.id, r.authenticationInfo.newCounter, rec.kind === 'login');
    return { organizer: found.organizer, rec };
  };

  const refuseIfNotWorking = (o: OrganizerRecord): void => {
    const state = registry.stateOf(o);
    if (state === 'held') throw new UserError('サーバーのデータを戻したので、いまは使えません。管理者が確かめたら、また使えます', 403);
    if (state === 'stopped') throw new UserError('この主催者の資格は、管理者が停止しています', 403);
    if (state === 'expired') throw new UserError('主催者の資格の期限が切れています。続けるときは、管理者に連絡してください', 403);
  };

  // ---------------------------------------------------------------- 最初の登録 (主催者コード)

  router.post(
    '/register/options',
    entryLimiter,
    handle(async (req, res) => {
      const { organizer, codeHash } = registry.checkCode(body(req).code);
      const options = await registrationOptions(req, organizer);
      registry.putChallenge(options.challenge, { kind: 'register', organizerId: organizer.id, codeHash });
      res.json({ ok: true, options, name: organizer.name });
    }),
  );

  router.post(
    '/register/verify',
    entryLimiter,
    handle(async (req, res) => {
      const challenge = challengeOf(body(req).response);
      const rec = registry.takeChallenge(challenge);
      if (!rec || rec.kind !== 'register' || !rec.organizerId || !rec.codeHash || !challenge) throw new UserError('時間切れです。主催者コードを入れるところから、やり直してください', 401);
      const credential = await verifyRegistration(req, rec, challenge);
      registry.registerFirstPasskey(rec.organizerId, rec.codeHash, passkeyFrom(credential, body(req).name));
      const o = registry.get(rec.organizerId)!;
      registry.record(o, 'register');
      events.notifyAdmins({ title: '主催者が登録しました', body: `主催者「${o.name}」が、パスキーを登録しました`, tag: 'organizer-register', url: '/manage/' }, false);
      console.log(`[league] 主催者 ${o.id} が、主催者コードでパスキーを登録しました`);
      res.status(201).json({ ok: true, token: registry.startSession(o.id, true), viaCode: false });
    }),
  );

  // ---------------------------------------------------------------- 一時コード (ほかの端末)

  router.post(
    '/device/options',
    entryLimiter,
    handle(async (req, res) => {
      const { organizer, codeHash } = registry.checkDeviceCode(body(req).code);
      if (organizer.passkeys.length >= MAX_PASSKEYS) throw new UserError(`パスキーは ${MAX_PASSKEYS} つまでです。ログインしている端末の「端末と通知」で、使っていないものを消してください`, 409);
      const options = await registrationOptions(req, organizer);
      registry.putChallenge(options.challenge, { kind: 'device', organizerId: organizer.id, codeHash });
      res.json({ ok: true, options, name: organizer.name });
    }),
  );

  router.post(
    '/device/verify',
    entryLimiter,
    handle(async (req, res) => {
      const challenge = challengeOf(body(req).response);
      const rec = registry.takeChallenge(challenge);
      if (!rec || rec.kind !== 'device' || !rec.codeHash || !challenge) throw new UserError('時間切れです。一時コードを入れるところから、やり直してください', 401);
      const credential = await verifyRegistration(req, rec, challenge);
      const o = registry.useDeviceCode(rec.codeHash);
      if (o.id !== rec.organizerId) throw new UserError('一時コードが、もう使えません。新しい一時コードを出してください', 401);
      registry.addPasskey(o.id, passkeyFrom(credential, body(req).name));
      registry.record(o, 'device-add');
      res.status(201).json({ ok: true, token: registry.startSession(o.id, true), viaCode: false });
    }),
  );

  router.post(
    '/device/login',
    entryLimiter,
    handle((req, res) => {
      const { codeHash } = registry.checkDeviceCode(body(req).code);
      const o = registry.useDeviceCode(codeHash);
      registry.record(o, 'device-login');
      res.json({ ok: true, token: registry.startSession(o.id, true, true), viaCode: true });
    }),
  );

  // ---------------------------------------------------------------- ログイン

  router.post(
    '/login/options',
    entryLimiter,
    handle(async (req, res) => {
      const options = await generateAuthenticationOptions({ rpID: rpIdOf(req), userVerification: 'required' });
      registry.putChallenge(options.challenge, { kind: 'login', organizerId: null });
      // 失敗として数えない (画面を開くたびに呼ぶので)
      res.json({ ok: true, options });
    }),
  );

  router.post(
    '/login/verify',
    entryLimiter,
    handle(async (req, res) => {
      const { organizer, rec } = await verifyAuthentication(req, null);
      if (rec.kind !== 'login') throw new UserError('パスキーを確かめられませんでした。もう一度試してください', 401);
      refuseIfNotWorking(organizer);
      registry.record(organizer, 'login');
      res.json({ ok: true, token: registry.startSession(organizer.id, true), viaCode: false });
    }),
  );

  // ---------------------------------------------------------------- ここから先は、ログインの証しが要る

  router.use((req: Request, res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : undefined;
    const a = registry.authenticate(token);
    if (!a) return void res.status(401).json({ ok: false, error: 'ログインが切れました。もう一度、パスキーでログインしてください' });
    Object.assign(req, { organizer: a.organizer, stepUp: a.stepUp, viaCode: a.viaCode, sessionKey: a.key });
    next();
  });
  const who = (req: Request): OrganizerRecord => (req as Authed).organizer;
  /** その場の確かめ直しが要る操作 */
  const needStepUp = (req: Request): void => {
    if (!(req as Authed).stepUp) throw new UserError((req as Authed).viaCode ? 'この操作の前に、一時コードでもう一度確かめてください' : 'この操作の前に、パスキーでもう一度確かめてください', 428);
  };
  const audit = (req: Request, action: string, target: unknown = '', detail = ''): void => registry.record(who(req), action, String(target), detail);

  router.get(
    '/me',
    handle((req, res) => {
      res.json({ ok: true, me: ops.me(who(req), (req as Authed).stepUp, deps.vapidPublicKey()), nameRequests: ops.nameRequestCount(who(req)), viaCode: (req as Authed).viaCode });
    }),
  );

  router.post(
    '/logout',
    handle((req, res) => {
      registry.endSession((req as Authed).sessionKey);
      audit(req, 'logout');
      res.json({ ok: true });
    }),
  );

  // その場の確かめ直し
  router.post(
    '/step-up/options',
    handle(async (req, res) => {
      const o = who(req);
      const options = await generateAuthenticationOptions({
        rpID: rpIdOf(req),
        userVerification: 'required',
        allowCredentials: o.passkeys.map((p) => ({ id: p.id, ...(p.transports ? { transports: p.transports } : {}) })),
      });
      registry.putChallenge(options.challenge, { kind: 'step-up', organizerId: o.id, sessionKey: (req as Authed).sessionKey });
      res.json({ ok: true, options });
    }),
  );

  router.post(
    '/step-up/verify',
    handle(async (req, res) => {
      const { rec } = await verifyAuthentication(req, who(req).id);
      if (rec.kind !== 'step-up' || rec.sessionKey !== (req as Authed).sessionKey) throw new UserError('パスキーを確かめられませんでした。もう一度試してください', 401);
      registry.markStepUp((req as Authed).sessionKey);
      res.json({ ok: true });
    }),
  );

  // 一時コードでの確かめ直し (この場だけ入った端末など。ログインしている自分の端末で出した一時コードを入れる)
  router.post(
    '/step-up/code',
    entryLimiter,
    handle((req, res) => {
      const { organizer, codeHash } = registry.checkDeviceCode(body(req).code);
      if (organizer.id !== who(req).id) throw new UserError('一時コードが違います', 401);
      registry.useDeviceCode(codeHash);
      registry.markStepUp((req as Authed).sessionKey);
      res.json({ ok: true });
    }),
  );

  // 一時コードを出す (ほかの端末で入る・確かめ直すため)
  router.post(
    '/device-code',
    handle((req, res) => {
      needStepUp(req);
      const r = registry.issueDeviceCode(who(req).id);
      audit(req, 'device-code');
      res.json({ ok: true, ...r });
    }),
  );

  // パスキーを消す
  router.post(
    '/passkeys/:id/delete',
    handle((req, res) => {
      needStepUp(req);
      registry.removePasskey(who(req).id, String(req.params.id));
      audit(req, 'passkey-delete');
      res.json({ ok: true, me: ops.me(registry.get(who(req).id)!, true, deps.vapidPublicKey()) });
    }),
  );

  // ---------------------------------------------------------------- グループ

  router.post(
    '/groups',
    handle((req, res) => {
      const r = ops.createGroup(who(req), body(req));
      audit(req, r.pending ? 'group-request' : 'group-create', r.group.id);
      if (r.pending) {
        events.notifyAdmins({ title: '新しい講座の承認待ち', body: `主催者「${who(req).name}」が、新しい講座を作りました。承認すると、発行できるようになります`, tag: 'organizer-group', url: '/manage/' }, false);
      }
      events.changed?.();
      res.status(201).json({ ok: true, ...r, me: ops.me(registry.get(who(req).id)!, (req as Authed).stepUp, deps.vapidPublicKey()) });
    }),
  );

  router.post(
    '/groups/:id',
    handle((req, res) => {
      ops.updateGroup(who(req), String(req.params.id), body(req));
      audit(req, 'group-update', req.params.id, Object.keys(body(req)).join(','));
      res.json({ ok: true, groups: ops.groups(who(req)) });
    }),
  );

  router.post(
    '/groups/:id/delete',
    handle((req, res) => {
      ops.deleteGroup(who(req), String(req.params.id));
      audit(req, 'group-delete', req.params.id);
      res.json({ ok: true, groups: ops.groups(registry.get(who(req).id)!) });
    }),
  );

  router.post(
    '/groups/:id/logout',
    handle((req, res) => {
      ops.cutGroupSessions(who(req), String(req.params.id));
      audit(req, 'group-logout', req.params.id);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- 人と発行

  router.get(
    '/people',
    handle((req, res) => {
      const group = req.query.group === undefined ? undefined : String(req.query.group);
      res.json({ ok: true, people: ops.people(who(req), group) });
    }),
  );

  router.post(
    '/issue',
    handle((req, res) => {
      needStepUp(req);
      const r = ops.issue(who(req), body(req));
      audit(req, 'issue', body(req).group, `${r.entries.length}`);
      events.changed?.();
      res.status(201).json({ ok: true, ...r });
    }),
  );

  router.get(
    '/codes/:serial',
    handle((req, res) => {
      needStepUp(req);
      const c = ops.codeOf(who(req), String(req.params.serial));
      audit(req, 'code-show', c.serial);
      res.json({ ok: true, code: c });
    }),
  );

  router.post(
    '/cards',
    handle((req, res) => {
      needStepUp(req);
      const cards = ops.cards(who(req), body(req).serials);
      audit(req, 'cards', '', `${cards.length}`);
      res.json({ ok: true, cards });
    }),
  );

  const peopleOp = (path: string, action: string, run: (o: OrganizerRecord, b: Record<string, unknown>) => number) =>
    router.post(
      `/people/${path}`,
      handle((req, res) => {
        const n = run(who(req), body(req));
        const serials = Array.isArray(body(req).serials) ? (body(req).serials as unknown[]).slice(0, 20).join(',') : '';
        audit(req, action, serials, `${n}`);
        events.changed?.();
        res.json({ ok: true, changed: n });
      }),
    );
  peopleOp('extend', 'extend', (o, b) => ops.extend(o, b));
  peopleOp('stop', 'stop', (o, b) => ops.stop(o, b.serials));
  peopleOp('unstop', 'unstop', (o, b) => ops.unstop(o, b.serials));
  peopleOp('logout', 'logout-people', (o, b) => ops.cutSessions(o, b.serials));
  peopleOp('login-keep', 'login-keep', (o, b) => ops.setLoginKeep(o, b.serials, b.loginKeep));
  peopleOp('candidates', 'candidates', (o, b) => ops.setCandidates(o, b.serials, b.candidates));
  peopleOp('move', 'move', (o, b) => ops.move(o, b.serials, b.group));

  // ---------------------------------------------------------------- 名前

  router.post(
    '/names/:serial/approve',
    handle((req, res) => {
      ops.approveName(who(req), String(req.params.serial), body(req).nickname);
      audit(req, 'name-approve', req.params.serial);
      events.changed?.();
      res.json({ ok: true });
    }),
  );

  router.post(
    '/names/:serial/reject',
    handle((req, res) => {
      ops.rejectName(who(req), String(req.params.serial), body(req).reason);
      audit(req, 'name-reject', req.params.serial);
      events.changed?.();
      res.json({ ok: true });
    }),
  );

  router.post(
    '/people/:serial/rename',
    handle((req, res) => {
      ops.rename(who(req), String(req.params.serial), body(req).nickname);
      audit(req, 'rename', req.params.serial);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- 見る

  router.get(
    '/ranking',
    handle((req, res) => {
      res.json({ ok: true, ...ops.ranking(who(req), String(req.query.group ?? '')) });
    }),
  );

  router.get(
    '/pairs',
    handle((req, res) => {
      res.json({ ok: true, pairs: ops.pairs(who(req), String(req.query.group ?? '')) });
    }),
  );

  router.get(
    '/pairs/:id',
    handle((req, res) => {
      res.json({ ok: true, pair: ops.pairDetail(who(req), String(req.params.id)) });
    }),
  );

  // ---------------------------------------------------------------- 通知

  router.post(
    '/push/subscribe',
    handle((req, res) => {
      registry.setPush(who(req).id, parseSubscription(body(req).subscription));
      audit(req, 'push-on');
      res.json({ ok: true });
    }),
  );

  router.post(
    '/push/unsubscribe',
    handle((req, res) => {
      const endpoint = body(req).endpoint;
      registry.removePush(who(req).id, typeof endpoint === 'string' ? endpoint : null);
      audit(req, 'push-off');
      res.json({ ok: true });
    }),
  );

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
