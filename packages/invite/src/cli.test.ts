import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliContext } from './commands.ts';
import { checkLedgerShape, emptyLedger, issue, loadLedger, revoke, saveLedger } from './ledger.ts';
import { PUBLIC_APPLY_GROUP, PUBLIC_APPLY_GROUP_NAME } from './code.ts';

const NOW = Date.UTC(2026, 10, 16, 3, 0); // 2026-11-16 12:00 JST
const SECRET = randomBytes(32).toString('base64');

let dir: string;
let ledgerFile: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invite-test-'));
  ledgerFile = path.join(dir, 'ledger.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(args: string[]) {
  let out = '';
  let err = '';
  const ctx: CliContext = { out: (t) => (out += t), err: (t) => (err += t), env: {}, now: NOW };
  const code = runCli(args, ctx);
  return { code, out, err };
}

describe('台帳', () => {
  it('通し番号は連続し、保存して読み直せる。新しい台帳は、ランダムな位置から始まる', () => {
    const a = emptyLedger();
    const b = emptyLedger();
    expect(a.nextSerial).toBeGreaterThanOrEqual(1);
    expect(a.nextSerial === b.nextSerial && a.nextSerial === 1).toBe(false);
    a.groups.push({ id: 1, name: '講習会', createdAt: NOW, validityDays: 30 });
    a.nextGroupId = 2;
    const created = issue(a, ['x', 'y', 'z'], { group: 1, expiryDay: null, now: NOW });
    expect(created.map((e) => e.serial)).toEqual([a.nextSerial - 3, a.nextSerial - 2, a.nextSerial - 1]);
    saveLedger(ledgerFile, a);
    expect(loadLedger(ledgerFile)).toEqual(a);
  });

  it('失効する。台帳にコードも秘密鍵も入らない', () => {
    const l = emptyLedger();
    const [x] = issue(l, ['x', 'y'], { group: 1, expiryDay: null, now: NOW });
    expect(revoke(l, x!.serial, NOW)).toBe(true);
    expect(revoke(l, x!.serial, NOW)).toBe(false); // すでに失効
    expect(revoke(l, 999_999_999, NOW)).toBe(false); // 台帳にない
    expect(JSON.stringify(l)).not.toContain(SECRET);
  });

  it('壊れた台帳は読まない', () => {
    fs.writeFileSync(ledgerFile, '{"version":2}');
    expect(() => loadLedger(ledgerFile)).toThrow('形式');
  });

  it('ログインを残す長さ・ログアウトさせる印は、なくてもよい (古い台帳もそのまま読める)。あるなら、形を確かめる', () => {
    const fresh = emptyLedger();
    expect(checkLedgerShape(fresh)).toBeNull();
    const withKeep = structuredClone(fresh);
    withKeep.groups[0]!.loginKeep = 'browser';
    withKeep.groups[0]!.sessionsSince = 5;
    withKeep.entries.push({ serial: 1, label: 'x', group: PUBLIC_APPLY_GROUP, expiryDay: null, issuedAt: 1, loginKeep: 3, sessionsSince: 9 });
    expect(checkLedgerShape(withKeep)).toBeNull();
    for (const bad of [0, 31, 1.5, 'forever']) {
      const g = structuredClone(fresh);
      (g.groups[0] as { loginKeep?: unknown }).loginKeep = bad;
      expect(checkLedgerShape(g), `グループ ${String(bad)}`).toContain('ログインを残す長さ');
      const e = structuredClone(withKeep);
      (e.entries[0] as { loginKeep?: unknown }).loginKeep = bad;
      expect(checkLedgerShape(e), `項目 ${String(bad)}`).toContain('ログインを残す長さ');
    }
  });

  it('候補の数は、なくてもよい (古い台帳もそのまま読める)。あるなら、0〜5 の整数', () => {
    const fresh = emptyLedger();
    const ok = structuredClone(fresh);
    ok.groups[0]!.candidates = 0;
    ok.entries.push({ serial: 1, label: 'x', group: PUBLIC_APPLY_GROUP, expiryDay: null, issuedAt: 1, candidates: 5 });
    expect(checkLedgerShape(ok)).toBeNull();
    for (const bad of [-1, 6, 1.5, '2']) {
      const g = structuredClone(fresh);
      (g.groups[0] as { candidates?: unknown }).candidates = bad;
      expect(checkLedgerShape(g), `グループ ${String(bad)}`).toContain('候補の数');
      const e = structuredClone(ok);
      (e.entries[0] as { candidates?: unknown }).candidates = bad;
      expect(checkLedgerShape(e), `項目 ${String(bad)}`).toContain('候補の数');
    }
  });

  it('グループの記録が正しくない台帳は、読まない', () => {
    const fresh = emptyLedger();
    expect(fresh.groups).toEqual([{ id: PUBLIC_APPLY_GROUP, name: PUBLIC_APPLY_GROUP_NAME, createdAt: 0, validityDays: null }]);
    expect(checkLedgerShape(fresh)).toBeNull();
    // 一般参加のグループがなければ断る
    expect(checkLedgerShape({ ...fresh, groups: [] })).toContain('一般参加');
    // グループの記録がない
    const noGroups = { version: 1, nextSerial: 100, entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] };
    expect(checkLedgerShape(noGroups)).toContain('グループの記録がありません');
    fs.writeFileSync(ledgerFile, JSON.stringify(noGroups));
    expect(() => loadLedger(ledgerFile)).toThrow('グループの記録がありません');

    // 項目が、記録のないグループを指していたら断る
    const dangling = { ...fresh, entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] };
    expect(checkLedgerShape(dangling)).toContain('グループの記録がない項目');
    // 記録が正しい形か (名前が空・ID の重複・有効日数が整数でない)
    const g1 = { id: 1, name: 'a', createdAt: 1, validityDays: 30 };
    const g0 = fresh.groups[0]!;
    expect(checkLedgerShape({ ...fresh, groups: [g0, { ...g1, name: '' }], nextGroupId: 2 })).toContain('グループの記録が正しくありません');
    expect(checkLedgerShape({ ...fresh, groups: [g0, g1, g1], nextGroupId: 2 })).toContain('グループの記録が正しくありません');
    expect(checkLedgerShape({ ...fresh, groups: [g0, { ...g1, validityDays: 1.5 }], nextGroupId: 2 })).toContain('グループの記録が正しくありません');
    // 正しいグループがあれば、項目も指せる
    const ok = { ...fresh, nextGroupId: 8, groups: [g0, { id: 7, name: '講習会', createdAt: 1, validityDays: 30 }], entries: dangling.entries };
    expect(checkLedgerShape(ok)).toBeNull();
    // 次の ID が、すでにあるグループの ID 以下だと、あとで ID がぶつかるので断る
    expect(checkLedgerShape({ ...ok, nextGroupId: 7 })).toContain('番号');
  });
});

describe('コマンド', () => {
  it('secret: 32バイトの新しい鍵を作る。毎回違う', () => {
    const a = run(['secret']).out.trim();
    const b = run(['secret']).out.trim();
    expect(Buffer.from(a, 'base64').length).toBe(32);
    expect(a).not.toBe(b);
  });

  it('使い方と、知らないコマンド', () => {
    expect(run(['help']).out).toContain('使い方');
    expect(run(['issue']).code).toBe(1);
    expect(run(['nanika']).code).toBe(1);
    expect(runCli([], { out: () => undefined, err: () => undefined, env: {}, now: NOW })).toBe(1);
  });
});

describe('実際のコマンド (Node で直接実行)', () => {
  it('node src/cli.ts で、秘密鍵を作れる', () => {
    const cli = path.resolve(import.meta.dirname, 'cli.ts');
    const secret = spawnSync(process.execPath, [cli, 'secret'], { encoding: 'utf8' }).stdout.trim();
    expect(Buffer.from(secret, 'base64').length).toBe(32);
  }, 30_000);
});
