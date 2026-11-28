// 試合の実行プログラムから使う API (/api/runner/*)。合言葉 (Authorization: Bearer ...) が要る。

import express, { type Router } from 'express';
import type { LeagueService } from './core.js';
import { bearer, handle, requireJson } from './http.js';

export function runnerRouter(deps: { service: LeagueService; token: string }): Router {
  const router = express.Router();
  router.use(bearer(deps.token));
  // 結果には2試合ぶんの記録とログが入る
  router.use(express.json({ limit: '2mb' }));

  router.post(
    '/claim',
    requireJson,
    handle((req, res) => {
      const body = (req.body ?? {}) as { protocol?: unknown; runnerId?: unknown };
      const runnerId = typeof body.runnerId === 'string' ? body.runnerId.slice(0, 64) : 'runner';
      res.json(deps.service.claim(body.protocol, runnerId));
    }),
  );

  router.post(
    '/jobs/:id/report',
    requireJson,
    handle((req, res) => {
      deps.service.report(String(req.params.id), req.body);
      res.json({ ok: true });
    }),
  );

  router.use((_req, res) => void res.status(404).json({ ok: false }));
  return router;
}
