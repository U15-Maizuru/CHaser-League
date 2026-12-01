// 統合テストの共通の準備: 設定・時計・台帳・HTTP のクライアント・実行プログラム。
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, expect } from 'vitest';
import { deriveCode, formatCode } from '@league/invite';
import type { RunnerOptions } from '@league/runner';
import { RUNNER_PROTOCOL, type ClaimResponse } from '@league/runner-protocol';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';

const FIXTURES = path.resolve(import.meta.dirname, '../../../packages/driver/fixtures');
export const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

export const SECRET = randomBytes(32).toString('base64');
/** 実行プログラムの合言葉 */
export const TOKEN = randomBytes(24).toString('hex');
/** 管理 API の合言葉 */
export const ADMIN = randomBytes(24).toString('hex');
export const DAY_MS = 86_400_000;

/** テストの時計 (ms)。clock.ms を書き換えて、時間を進める */
export const clock = { ms: Date.UTC(2026, 10, 17, 3, 0, 0) };
export const now = (): number => clock.ms;

/** 台帳に入れておく通し番号と、そのニックネーム (コードは、通し番号と秘密鍵から決まる) */
export const SERIALS = [101, 202, 303, 404];
export const LABELS: Record<number, string> = { 101: 'たろう', 202: 'はな', 303: 'じろう', 404: 'さくら' };
export const code = (serial: number): string => formatCode(deriveCode(serial, SECRET));

/** 台帳を、テスト用の内容で書く。revoked の通し番号は、失効にする */
export function seedLedger(dataDir: string, revoked: number[] = []): void {
  const entries = SERIALS.map((serial) => ({
    serial,
    label: LABELS[serial]!,
    group: 1,
    expiryDay: null,
    issuedAt: 0,
    ...(revoked.includes(serial) ? { revokedAt: 1 } : {}),
  }));
  const groups = [
    { id: 0, name: '公開申請', createdAt: 0, validityDays: null },
    { id: 1, name: 'テスト', createdAt: 0, validityDays: null },
  ];
  fs.writeFileSync(path.join(dataDir, 'invite-ledger.json'), JSON.stringify({ version: 1, nextSerial: 1_000_000, nextGroupId: 2, groups, entries }));
}

/** テストが作った一時のフォルダ (終わったら消す)。自分で作るテストは、ここに足す */
export const tmpDirs: string[] = [];
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

export function makeConfig(over: Partial<ServiceConfig> = {}): ServiceConfig {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'league-service-'));
  tmpDirs.push(dataDir);
  seedLedger(dataDir);
  return {
    port: 0,
    dataDir,
    inviteSecret: SECRET,
    runnerToken: TOKEN,
    adminToken: ADMIN,
    codeDays: 30,
    applyMode: 'manual',
    applyMaxPending: 200,
    applyRevealDays: 7,
    // 基準 Bot は、使うテストだけで入れる (ほかのテストの対戦の組み方を変えないため)
    anchors: [],
    anchorsEnabled: false,
    languages: ['javascript'],
    secureCookies: false,
    sessionDays: 7,
    leaseMs: 20 * 60_000,
    turnTimeoutMs: 10_000,
    thinkBudgetMs: 200_000,
    leagueWebDist: path.join(dataDir, 'no-web'),
    manageWebDist: path.join(dataDir, 'no-manage-web'),
    pushSubject: 'https://example.com',
    corsOrigin: undefined,
    league: {},
    ...over,
  };
}

export class Client {
  cookie = '';
  constructor(
    private readonly base: string,
    private readonly bearer?: string,
  ) {}

  async req(method: string, pathname: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + pathname, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(this.bearer ? { Authorization: `Bearer ${this.bearer}` } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json, headers: res.headers };
  }

  login(serial: number) {
    return this.req('POST', '/api/league/login', { code: code(serial) });
  }
}

/** 実行プログラムの設定。テストの Bot は自分で書いたもの (driver の fixtures) だけなので、隔離なし (sandbox: 'none') で動かす */
export const runnerOpts = (s: RunningService): RunnerOptions => ({
  serviceUrl: `http://localhost:${s.port}`,
  token: TOKEN,
  runnerId: 'test-runner',
  sandbox: 'none',
  log: () => undefined,
});

/** 実行プログラムの代わりに、試合を直接問い合わせる */
export async function claimRaw(s: RunningService, protocol: unknown = RUNNER_PROTOCOL) {
  const res = await fetch(`http://localhost:${s.port}/api/runner/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ protocol, runnerId: 'raw' }),
  });
  const text = await res.text();
  let json: ClaimResponse | null = null;
  try {
    json = JSON.parse(text) as ClaimResponse;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** 実行プログラムの代わりに、結果を直接送る */
export async function reportRaw(s: RunningService, jobId: string, body: unknown) {
  const res = await fetch(`http://localhost:${s.port}/api/runner/jobs/${jobId}/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as unknown };
}

/**
 * 1 つの describe の中で、サービスを立てて使う共通の準備。テストが終わるたびに止める。
 * start: 設定を作って起動する (applyLimit: 公開申請の回数の上限)。applyFor: 申請して、受付キーを返す。statusOf: 受付キーで状態を見る
 */
export function harness() {
  let s: RunningService | null = null;
  const url = (): string => `http://localhost:${s!.port}`;
  const anon = (): Client => new Client(url());
  const admin = (): Client => new Client(url(), ADMIN);
  afterEach(async () => {
    await s?.close();
    s = null;
  });

  async function start(over: Partial<ServiceConfig> = {}, applyLimit = 100): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now, applyLimit });
    return config;
  }

  async function applyFor(nickname: string, client = anon()): Promise<string> {
    const r = await client.req('POST', '/api/league/apply', { nickname });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.receiptKey as string;
  }

  const statusOf = (key: unknown, client = anon()) => client.req('POST', '/api/league/apply/status', { receiptKey: key });

  return {
    /** 起動中のサービス (再起動するテストは、ここへ代入する) */
    get s(): RunningService | null {
      return s;
    },
    set s(v: RunningService | null) {
      s = v;
    },
    url,
    anon,
    admin,
    start,
    applyFor,
    statusOf,
  };
}
