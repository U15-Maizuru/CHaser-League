// 失効した人の、完全な削除のテスト: 試合の記録が期限で消えたあとに、台帳・Entry・プログラム・設定・印を消す。通し番号は戻さない

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { userIdOf } from '@league/invite';
import type { PairRecord } from '@league/league';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { OLD_VERSIONS_KEPT } from './core.js';
import { PURGE_MARGIN_DAYS, purgeRevoked } from './purge.js';
import { ADMIN, Client, DAY_MS, clock, fixture, makeConfig, now } from './test-harness.js';

describe('失効した人の完全な削除', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<{ player: Client; entryId: string }> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { player, entryId: r.json.entry.id as string };
  }
  const wait = (): number => (s!.service.league.config.retentionDays + PURGE_MARGIN_DAYS) * DAY_MS;
  const inLedger = (serial: number): boolean => s!.ledger.isIssued(serial);
  /** リーグの中の、試合の記録の置き場 (記録が残っている・期限で消えた、の状態を作るため) */
  const pairsOf = (): PairRecord[] => (s!.service.league as unknown as { pairs: PairRecord[] }).pairs;
  /** 2 つの Entry の試合の記録 */
  const pairRecord = (a: string, b: string): PairRecord => {
    const rated = { a: { rating: 1500, rd: 300 }, b: { rating: 1500, rd: 300 } };
    return { id: 'p1', at: now(), a, b, seed: 1, games: [] as unknown as PairRecord['games'], scoreA: 1, before: rated, after: rated };
  };

  it('失効してから、試合の記録の期限 + 1 日がたつと、台帳・Entry・設定・印が消える。ほかの人と、通し番号は残る', async () => {
    const config = await start();
    const a = await submitAs(101);
    const b = await submitAs(202);
    // 2 回目の提出 (古い版の Entry も、まとめて消える)
    clock.ms += 60_000;
    await a.player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    const userId = userIdOf(101);
    s!.service.profiles.profileOf(userId); // 設定がある
    s!.service.flags.add(userId, [{ level: 'warning', kind: 'flood', detail: 'x', at: now(), entryId: a.entryId } as never]);
    expect(s!.service.league.allEntries().filter((e) => e.userId === userId)).toHaveLength(2);

    const revokedAt = now();
    expect((await admin().req('POST', '/api/admin/revoke', { serial: 101 })).status).toBe(200);

    // まだ早い: 何も消えない
    clock.ms = revokedAt + wait() - 1;
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(0);
    expect(inLedger(101)).toBe(true);
    expect(s!.service.league.allEntries().some((e) => e.userId === userId)).toBe(true);

    // 期限がきた
    clock.ms = revokedAt + wait();
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(1);
    expect(inLedger(101)).toBe(false);
    expect(s!.service.league.allEntries().some((e) => e.userId === userId)).toBe(false);
    expect(s!.service.flags.of(userId)).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(config.dataDir, 'profiles.json'), 'utf8'))[userId]).toBeUndefined();
    // 失効していない人は、そのまま
    expect(inLedger(202)).toBe(true);
    expect(s!.service.league.entry(b.entryId)?.status).toBe('active');
    // 通し番号は戻さない
    const ledgerFile = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'invite-ledger.json'), 'utf8'));
    expect(ledgerFile.entries.map((e: { serial: number }) => e.serial)).not.toContain(101);
    expect(ledgerFile.nextSerial).toBe(1_000_000);
    // 消したコードは、「発行していない」と断られる
    const again = await new Client(url()).login(101);
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.status).toBeLessThan(500);
    // 何度呼んでも、同じ
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(0);
  });

  it('古い版の Entry を整理しても、次の提出の版の番号がぶつからない。現役の版と、履歴に残す分は残る', async () => {
    await start();
    const a = await submitAs(101);
    const userId = userIdOf(101);
    // 提出を重ねる (続けての提出は間隔をあける)
    for (let i = 0; i < OLD_VERSIONS_KEPT + 3; i++) {
      clock.ms += 60_000;
      const r = await a.player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
    }
    const mine = (): string[] => s!.service.league.allEntries().filter((e) => e.userId === userId).map((e) => e.id);
    expect(mine()).toHaveLength(OLD_VERSIONS_KEPT + 4);
    expect(s!.service.pruneOldVersions()).toBe(3);
    expect(mine()).toHaveLength(OLD_VERSIONS_KEPT + 1);
    // 現役の版 (いちばん大きい番号) は残る。古い版は、新しいほうから残る
    const latest = `${userId}.${OLD_VERSIONS_KEPT + 4}`;
    expect(s!.service.league.entry(latest)?.status).toBe('active');
    expect(mine()).not.toContain(`${userId}.1`);
    // 整理のあとも、提出できて、番号は続きになる
    clock.ms += 60_000;
    const next = await a.player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(next.status, JSON.stringify(next.json)).toBe(201);
    expect(next.json.entry.id).toBe(`${userId}.${OLD_VERSIONS_KEPT + 5}`);
    expect(s!.service.pruneOldVersions()).toBe(1);
    // 履歴 (マイページ) は、現役 + 古い版 OLD_VERSIONS_KEPT 件
    expect((await a.player.req('GET', '/api/league/me')).json.entries).toHaveLength(OLD_VERSIONS_KEPT + 1);
  });

  it('失効していない人は、消さない', async () => {
    await start();
    await submitAs(101);
    clock.ms += 1000 * DAY_MS;
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(0);
    expect(inLedger(101)).toBe(true);
    expect(s!.ledger.purge(101)).toBe(false);
    expect(s!.service.purgeUser(userIdOf(101))).toBe(false);
  });

  it('その人が出た試合の記録が残っているあいだは、消さない (記録の相手の名前が宙に浮かないように)', async () => {
    await start();
    const a = await submitAs(101);
    const b = await submitAs(202);
    expect((await admin().req('POST', '/api/admin/revoke', { serial: 101 })).status).toBe(200);
    // 記録を、リーグの中に置く
    pairsOf().push(pairRecord(a.entryId, b.entryId));
    clock.ms += wait();
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(0);
    expect(inLedger(101)).toBe(true);
    expect(s!.service.league.entry(a.entryId)).toBeDefined();
    // 記録がなくなれば、次の機会に消える
    pairsOf().length = 0;
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(1);
    expect(inLedger(101)).toBe(false);
  });

  it('一度も提出していない人 (Entry がない人) も、消える', async () => {
    await start();
    expect((await admin().req('POST', '/api/admin/revoke', { serial: 303 })).status).toBe(200);
    clock.ms += wait();
    expect(purgeRevoked(s!.ledger, s!.service, now())).toBe(1);
    expect(inLedger(303)).toBe(false);
  });

  it('消した人の試合の記録が、もし残っていても、名前は「削除された参加者」になる (保険)', async () => {
    await start();
    const b = await submitAs(202);
    pairsOf().push(pairRecord('u00000.1', b.entryId)); // 'u00000.1' は、存在しない (消した) Entry
    const r = await b.player.req('GET', '/api/league/pairs?mine=1');
    expect(r.status).toBe(200);
    expect(r.json.pairs[0].a.name).toBe('削除された参加者'); // ID ではなく、名前が出る
    expect(r.json.pairs[0].b.name).toBe('はな');
  });
});
