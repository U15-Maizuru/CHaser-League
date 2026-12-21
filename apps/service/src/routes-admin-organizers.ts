// 管理 API の、主催者の管理 (管理アプリから)。仕様: docs/league/organizer.md。
//
//   GET  /organizers                    主催者の一覧と、最近の操作の記録
//   POST /organizers                    主催者を作り、主催者コードを出す (依頼がなくても出せる)
//   POST /organizers/:id                名前・主催者ごとの設定・資格の期限・確認待ちに残すか
//   POST /organizers/:id/code           主催者コードを出し直す
//   POST /organizers/:id/stop|resume|delete
//   POST /organizers/:id/groups         グループを担当させる (付け替えも)
//   GET  /organizers/:id/audit          その主催者の操作の記録
//   POST /groups/:id/unassign           グループの担当を外す
//   POST /groups/:id/approve            主催者が作った講座 (G2) を承認する
//   POST /groups/:id/expiry-lock        グループの既定の有効日数の固定
//   POST /codes/expiry-lock             人の期限の固定

import type { Router } from 'express';
import { PUBLIC_APPLY_GROUP, type OrganizerAdminView } from '@league/invite';
import { UserError } from './errors.js';
import { handle, requireJson } from './http.js';
import type { OrganizerNotifier } from './organizer-notifier.js';
import type { OrganizerOps } from './organizer-ops.js';
import type { OrganizerRecord, OrganizerRegistry } from './organizers.js';
import { groupId } from './routes-admin-people.js';
import type { ServerLedger } from './server-ledger.js';

export interface OrganizerAdminDeps {
  registry: OrganizerRegistry;
  ops: OrganizerOps;
  ledger: ServerLedger;
  notifier: OrganizerNotifier;
}

export function registerOrganizerAdminRoutes(router: Router, deps: OrganizerAdminDeps): void {
  const { registry, ops, ledger } = deps;
  const groupName = (id: number) => ledger.groupById(id)?.name ?? '';
  const view = (o: OrganizerRecord): OrganizerAdminView => ({
    id: o.id,
    name: o.name,
    createdAt: o.createdAt,
    expiresAt: o.expiresAt,
    state: registry.stateOf(o),
    self: o.self === true,
    keepInAdminQueue: o.keepInAdminQueue === true,
    settings: { ...o.settings },
    groups: o.groups.filter((g) => ledger.groupById(g)).map((id) => ({ id, name: groupName(id) })),
    pendingGroups: o.pendingGroups.filter((g) => ledger.groupById(g)).map((id) => ({ id, name: groupName(id) })),
    activeCount: ops.activeCount(o),
    passkeys: o.passkeys.length,
    codeExpiresAt: o.code ? o.code.expiresAt : null,
    lastLoginAt: o.lastLoginAt ?? null,
    pushCount: o.push.length,
  });
  const list = () => ({ organizers: registry.all().map(view), audit: registry.audit(100) });
  const id = (raw: unknown): string => {
    const s = String(raw);
    if (!/^[0-9a-f]{1,32}$/.test(s)) throw new UserError('主催者が正しくありません', 400);
    return s;
  };
  /** 担当にできるグループか (あって、一般参加のグループでない) */
  const assignable = (raw: unknown): number => {
    const g = typeof raw === 'number' ? raw : groupId(String(raw));
    if (!Number.isInteger(g) || !ledger.groupById(g)) throw new UserError('そのグループはありません', 404);
    if (g === PUBLIC_APPLY_GROUP) throw new UserError('一般参加のグループは、主催者の担当にできません', 409);
    return g;
  };

  router.get('/organizers', (_req, res) => {
    res.json({ ok: true, ...list() });
  });

  router.post(
    '/organizers',
    requireJson,
    handle((req, res) => {
      const b = (req.body ?? {}) as { name?: unknown; settings?: unknown; termDays?: unknown; self?: unknown; groups?: unknown };
      if (b.groups !== undefined && !Array.isArray(b.groups)) throw new UserError('担当のグループの指定が正しくありません');
      const groups = ((b.groups as unknown[] | undefined) ?? []).map(assignable);
      const r = registry.create({ name: b.name, settings: b.settings, termDays: b.termDays, self: b.self, groups });
      console.log(`[league] 管理 API で、主催者 ${r.organizer.id} を作り、主催者コードを出しました`);
      res.status(201).json({ ok: true, code: { organizerId: r.organizer.id, code: r.code, expiresAt: r.expiresAt }, ...list() });
    }),
  );

  router.post(
    '/organizers/:id',
    requireJson,
    handle((req, res) => {
      registry.update(id(req.params.id), (req.body ?? {}) as Record<string, unknown>);
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/organizers/:id/code',
    requireJson,
    handle((req, res) => {
      const oid = id(req.params.id);
      const r = registry.reissueCode(oid);
      console.log(`[league] 管理 API で、主催者 ${oid} の主催者コードを出し直しました`);
      res.status(201).json({ ok: true, code: { organizerId: oid, ...r }, ...list() });
    }),
  );

  router.post(
    '/organizers/:id/stop',
    requireJson,
    handle((req, res) => {
      registry.stop(id(req.params.id));
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/organizers/:id/resume',
    requireJson,
    handle((req, res) => {
      registry.resume(id(req.params.id));
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/organizers/:id/delete',
    requireJson,
    handle((req, res) => {
      registry.remove(id(req.params.id));
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/organizers/:id/groups',
    requireJson,
    handle((req, res) => {
      const oid = id(req.params.id);
      registry.assignGroup(oid, assignable((req.body as { group?: unknown } | undefined)?.group));
      res.json({ ok: true, ...list() });
    }),
  );

  router.get(
    '/organizers/:id/audit',
    handle((req, res) => {
      res.json({ ok: true, audit: registry.audit(500, id(req.params.id)) });
    }),
  );

  router.post(
    '/groups/:id/unassign',
    requireJson,
    handle((req, res) => {
      registry.unassignGroup(assignable(req.params.id));
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/groups/:id/approve',
    requireJson,
    handle((req, res) => {
      const o = registry.approveGroup(assignable(req.params.id));
      deps.notifier.groupApproved(o);
      console.log(`[league] 管理 API で、主催者 ${o.id} の講座 ${req.params.id} を承認しました`);
      res.json({ ok: true, ...list() });
    }),
  );

  router.post(
    '/groups/:id/expiry-lock',
    requireJson,
    handle((req, res) => {
      const locked = (req.body as { locked?: unknown } | undefined)?.locked;
      if (typeof locked !== 'boolean') throw new UserError('固定するかは、true か false にしてください');
      if (!ledger.setGroupExpiryLock(assignable(req.params.id), locked)) throw new UserError('そのグループはありません', 404);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/codes/expiry-lock',
    requireJson,
    handle((req, res) => {
      const b = (req.body ?? {}) as { serials?: unknown; locked?: unknown };
      if (typeof b.locked !== 'boolean') throw new UserError('固定するかは、true か false にしてください');
      if (!Array.isArray(b.serials) || b.serials.length === 0 || b.serials.length > 5000 || b.serials.some((s) => typeof s !== 'number' || !Number.isInteger(s) || !ledger.isIssued(s))) {
        throw new UserError('通し番号の一覧を指定してください');
      }
      res.json({ ok: true, changed: ledger.setExpiryLock(b.serials as number[], b.locked) });
    }),
  );
}
