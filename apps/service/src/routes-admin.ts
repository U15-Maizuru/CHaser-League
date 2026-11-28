// 管理 API (/api/admin/*)。合言葉 (Authorization: Bearer ...) が要る。管理者の PC の CLI (`invite remote`) から使う。
// 招待コードの一括発行・一覧・失効と、公開申請の承認・却下。

import express, { type Router } from 'express';
import type { ApplyService } from './apply.js';
import type { CodeAdmin } from './codes.js';
import { bearer, handle, requireJson } from './http.js';

export function adminRouter(deps: { codes: CodeAdmin; apply: ApplyService; token: string }): Router {
  const { codes, apply } = deps;
  const router = express.Router();
  router.use(bearer(deps.token));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store'); // 一括発行の応答には、招待コードが入る
    next();
  });
  router.use(express.json({ limit: '64kb' })); // 一括発行は、最大 500 人ぶんのニックネームが入る

  // 一括発行 (講習会で配る、など)。ニックネームは、その場でサーバーの台帳に登録される。応答に、コードが入る
  router.post(
    '/issue',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { labels?: unknown; groupName?: unknown; days?: unknown; noExpiry?: unknown };
      res.status(201).json({ ok: true, ...codes.issueBatch(body.labels, { groupName: body.groupName, days: body.days, noExpiry: body.noExpiry }) });
    }),
  );

  // 発行済みのコードの一覧 (コードそのものは入らない)
  router.get('/issued', (_req, res) => {
    res.json({ ok: true, issued: codes.issuedList() });
  });

  router.post(
    '/revoke',
    requireJson,
    handle((req, res) => {
      codes.revoke((req.body as { serial?: unknown } | undefined)?.serial);
      res.json({ ok: true });
    }),
  );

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

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
