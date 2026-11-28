import { describe, expect, it } from 'vitest';
import { AdminClient, AdminError, csvField, entriesToCsv, expiryText, jstDate, jstDateTime, rankingToCsv } from './client.ts';

/** fetch のふりをする。calls に、送られた要求が入る */
function fake(respond: (url: string, init: RequestInit) => Response | Promise<Response> | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = await respond(url, init);
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  return { f, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('AdminClient', () => {
  it('URL・合言葉が空のときは、つながずに止まる。URL の末尾の / は除く', async () => {
    expect(() => new AdminClient({ baseUrl: '', token: 'x' })).toThrow(AdminError);
    expect(() => new AdminClient({ baseUrl: 'example.com', token: 'x' })).toThrow('URL');
    expect(() => new AdminClient({ baseUrl: 'https://a.example', token: '  ' })).toThrow('合言葉');
    const { f, calls } = fake(() => json({ ok: true, issued: [] }));
    expect(await new AdminClient({ baseUrl: 'https://a.example///', token: ' tok ', fetch: f }).issued()).toEqual([]);
    expect(calls[0]!.url).toBe('https://a.example/api/admin/issued');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('issue: 指定したものだけ送る (undefined は送らない)', async () => {
    const { f, calls } = fake(() => json({ ok: true, entries: [], warnings: [] }, 201));
    const c = new AdminClient({ baseUrl: 'https://a.example', token: 't', fetch: f });
    await c.issue(['あ'], { groupName: '講習会A' });
    await c.issue(['い'], { groupName: '講習会A', days: 14 });
    await c.issue(['う'], { groupName: '講習会B', noExpiry: true, days: undefined });
    expect(calls.map((x) => JSON.parse(String(x.init.body)))).toEqual([
      { labels: ['あ'], groupName: '講習会A' },
      { labels: ['い'], groupName: '講習会A', days: 14 },
      { labels: ['う'], groupName: '講習会B', noExpiry: true },
    ]);
  });

  it('revoke: 通し番号を送る', async () => {
    const { f, calls } = fake(() => json({ ok: true }));
    await new AdminClient({ baseUrl: 'https://a.example', token: 't', fetch: f }).revoke(77);
    expect(calls[0]!.url).toBe('https://a.example/api/admin/revoke');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ serial: 77 });
  });

  it('401・管理 API なし・サーバーのエラー・つながらない・時間切れを、分かる言葉の AdminError にする', async () => {
    const make = (r: Response | Error) => new AdminClient({ baseUrl: 'https://a.example', token: 't', fetch: fake(() => r).f });
    await expect(make(json({}, 401)).issued()).rejects.toMatchObject({ status: 401, message: expect.stringContaining('合言葉が違います') });
    await expect(make(json({}, 404)).issued()).rejects.toMatchObject({ status: 404, message: expect.stringContaining('管理 API がありません') });
    await expect(make(json({ ok: false, error: '発行したコードではありません' }, 404)).revoke(1)).rejects.toMatchObject({ status: 404, message: '発行したコードではありません' });
    await expect(make(json({ ok: false, error: 'すでに失効しています' }, 409)).revoke(1)).rejects.toMatchObject({ status: 409, message: 'すでに失効しています' });
    await expect(make(new Response('<html>', { status: 502 })).issued()).rejects.toMatchObject({ status: 502, message: expect.stringContaining('502') });
    await expect(make(new TypeError('fetch failed')).issued()).rejects.toMatchObject({ status: 0, message: expect.stringContaining('つながりません') });
    const timeout = Object.assign(new Error('x'), { name: 'TimeoutError' });
    await expect(make(timeout).issued()).rejects.toMatchObject({ status: 0, message: expect.stringContaining('時間切れ') });
  });
});

describe('表示・CSV', () => {
  it('日付は日本時間。有効期限は、使える最後の日を出す', () => {
    const endOfDay = Date.UTC(2026, 11, 20, 15, 0); // 日本時間 12/21 0:00 = 12/20 の終わり
    expect(jstDate(endOfDay)).toBe('2026-12-21');
    expect(expiryText(endOfDay)).toBe('2026-12-20');
    expect(expiryText(null)).toBe('期限なし');
    expect(jstDateTime(Date.UTC(2026, 10, 18, 3, 5))).toBe('2026-11-18 12:05');
  });

  it('CSV: BOM つき・CRLF。カンマや引用符を含む名前も壊れない', () => {
    expect(csvField('a')).toBe('a');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('"x"')).toBe('"""x"""');
    const csv = entriesToCsv([
      { serial: 1, nickname: 'たろう', code: 'AAAAA-BBBBB', expiresAt: Date.UTC(2026, 11, 20, 15, 0) },
      { serial: 2, nickname: 'は,な', code: 'CCCCC-DDDDD', expiresAt: null },
    ]);
    expect(csv.startsWith('﻿nickname,code,expires\r\n')).toBe(true);
    expect(csv).toContain('たろう,AAAAA-BBBBB,2026-12-20\r\n');
    expect(csv).toContain('"は,な",CCCCC-DDDDD,期限なし\r\n');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('順位表の CSV: BOM つき。順位のついた人、暫定の人、AI の順。レーティングは整数にする', () => {
    const row = (rank: number, name: string, rating: number) => ({ rank, id: name, name, rating, rd: 50, score: 0, games: 3, wins: 2, draws: 0, losses: 1 });
    const ai = { ...row(0, 'スカウト', 1445), level: 2, style: '偵察', summary: '' };
    const csv = rankingToCsv({ ranked: [row(1, 'たろう', 1612.4)], provisional: [row(0, 'は,な', 1500)], anchors: [ai] });
    expect(csv.split('\r\n')).toEqual(['﻿順位,名前,レーティング,試合,勝ち,引き分け,負け', '1,たろう,1612,3,2,0,1', '(暫定),"は,な",1500,3,2,0,1', '(AI),スカウト,1445,3,2,0,1', '']);
  });

  it('グループの中の順位表の CSV: 全体の順位の列が付く (暫定の人と AI は空)', () => {
    const row = (rank: number, name: string, overallRank: number) => ({ rank, id: name, name, rating: 1500, rd: 50, score: 0, games: 3, wins: 2, draws: 0, losses: 1, overallRank });
    const ai = { rank: 0, id: 'ai', name: 'スカウト', rating: 1445, rd: 50, score: 0, games: 3, wins: 2, draws: 0, losses: 1, level: 2, style: '偵察', summary: '' };
    const csv = rankingToCsv({ ranked: [row(1, 'たろう', 4)], provisional: [row(0, 'はな', 0)], anchors: [ai] });
    expect(csv.split('\r\n')).toEqual(['﻿順位,全体の順位,名前,レーティング,試合,勝ち,引き分け,負け', '1,4,たろう,1500,3,2,0,1', '(暫定),,はな,1500,3,2,0,1', '(AI),,スカウト,1445,3,2,0,1', '']);
  });
});
