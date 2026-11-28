// 管理 API (/api/admin/*)。合言葉 (Authorization: Bearer ...) が要る。管理者の PC の CLI (`invite remote`) から使う。

import express, { type Router } from 'express';
import type { CodeAdmin } from './codes.js';
import { bearer, handle, requireJson } from './http.js';

export function adminRouter(deps: { codes: CodeAdmin; token: string }): Router {
  const { codes } = deps;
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

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
