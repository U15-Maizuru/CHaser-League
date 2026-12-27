// 管理 API (/api/admin/*) のうち、人のもの: 一括発行・グループ・コード・参加者・ニックネームの申請・許可待ち

import type { Router } from 'express';
import { handle, requireJson } from './http.js';
import type { AdminRouteDeps } from './routes-admin.js';

/** URL の中のグループの ID */
export const groupId = (raw: string): number => (/^[0-9]{1,9}$/.test(raw) ? Number(raw) : Number.NaN);

export function registerPeopleRoutes(router: Router, deps: AdminRouteDeps): void {
  const { codes, reviews, ledger, participants, nameRequests } = deps;

  // 一括発行 (講習会で配る、など)。ニックネームは、その場でサーバーの台帳に登録される。応答に、コードが入る
  router.post(
    '/issue',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { labels?: unknown; group?: unknown; groupName?: unknown; days?: unknown; noExpiry?: unknown; provisional?: unknown; provisionalDays?: unknown };
      res.status(201).json({ ok: true, ...codes.issueBatch(body.labels, { group: body.group, groupName: body.groupName, days: body.days, noExpiry: body.noExpiry, provisional: body.provisional, provisionalDays: body.provisionalDays }) });
    }),
  );

  // グループの一覧 (一般参加のグループが先頭。発行した数・有効な数つき)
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
      const body = (req.body ?? {}) as { name?: unknown; validityDays?: unknown; loginKeep?: unknown; showRanking?: unknown; visibility?: unknown; allowNickname?: unknown; candidates?: unknown };
      const { name, validityDays, loginKeep, showRanking, visibility, allowNickname, candidates } = body;
      res.json({ ok: true, groups: codes.updateGroup(groupId(String(req.params.id)), { name, validityDays, loginKeep, showRanking, visibility, allowNickname, candidates }) });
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
  // このグループの、試合を待っている人の順番を優先にする / 全員の優先をやめる
  router.post(
    '/groups/:id/priority',
    requireJson,
    handle((req, res) => {
      res.json({ ok: true, changed: codes.setGroupPriority(groupId(String(req.params.id)), (req.body as { priority?: unknown } | undefined)?.priority) });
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

  // 選んだ人だけの、控えの数 (0〜5。null は、グループに従う)。すぐに効く
  router.post(
    '/codes/candidates',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { serials?: unknown; candidates?: unknown };
      res.json({ ok: true, changed: codes.setCandidates(body.serials, body.candidates) });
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

  // 選んだ人の、試合の順番を優先にする / やめる (変わるのは順番だけ。落ち着いたら自動で外れる)
  router.post(
    '/codes/priority',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { serials?: unknown; priority?: unknown };
      res.json({ ok: true, changed: codes.setPriority(body.serials, body.priority) });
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
      const body = req.body as { excluded?: unknown; note?: unknown; message?: unknown } | undefined;
      participants.setExcluded(String(req.params.userId), body?.excluded, body?.note, body?.message);
      res.json({ ok: true, participants: participants.list() });
    }),
  );

  // 本人が出した、ニックネームの申請 (承認待ち。古い順)。承認・直して承認・却下。警告のないものは、まとめて承認できる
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

  // 台帳の写し (バックアップ用)。ニックネームが入る
  router.get('/export', (_req, res) => {
    res.json({ ok: true, ledger: ledger.snapshot() });
  });

  // 許可待ちの人 (組み込みの AI とだけ対戦している人)。プログラムの中身は /reviews/:serial/source
  router.get('/reviews', (_req, res) => {
    res.json({ ok: true, reviews: reviews.list() });
  });

  router.get(
    '/reviews/:serial/source',
    handle((req, res) => {
      res.json({ ok: true, program: reviews.source(req.params.serial, req.query.entry) });
    }),
  );

  router.post(
    '/reviews/:serial/ok',
    requireJson,
    handle((req, res) => {
      reviews.ok(req.params.serial);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/reviews/:serial/hold',
    requireJson,
    handle((req, res) => {
      reviews.hold(req.params.serial);
      res.json({ ok: true });
    }),
  );
}
