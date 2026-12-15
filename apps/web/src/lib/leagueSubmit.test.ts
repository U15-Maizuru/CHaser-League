// リーグにエントリーための通信と判定。fetch は差し替える (サーバーは立てない)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptsLanguage, candidateRoom, checkReady, latestEntry, league, LeagueError, type LeagueMe } from './leagueSubmit';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** 順に応答を返す fetch。応答は [状態コード, JSON] */
function stubFetch(...responses: ([number, unknown] | Error)[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const r = responses.shift();
      if (r === undefined) throw new Error('想定外の呼び出し');
      if (r instanceof Error) throw r;
      return new Response(JSON.stringify(r[1]), { status: r[0] });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const me = (over: Partial<LeagueMe> = {}): LeagueMe => ({ userId: 'u00001', nickname: 'たろう', languages: ['javascript'], entries: [], ...over });

describe('通信', () => {
  it('me: ログインしていなければ null (401)。ほかの失敗は、そのまま投げる', async () => {
    stubFetch([401, { ok: false, error: 'ログインしてください' }]);
    expect(await league.me()).toBeNull();
    stubFetch([500, { ok: false, error: 'サーバーのエラー' }]);
    await expect(league.me()).rejects.toMatchObject({ status: 500, message: 'サーバーのエラー' });
  });

  it('me: 同じオリジンのクッキーで、GET /api/league/me', async () => {
    const calls = stubFetch([200, { ok: true, ...me() }]);
    expect(await league.me()).toMatchObject({ nickname: 'たろう' });
    expect(calls[0]).toMatchObject({ url: '/api/league/me', init: { method: 'GET', credentials: 'same-origin' } });
  });

  it('login: コードを JSON で送る。失敗は、サーバーの文言のまま、状態コードつきで投げる', async () => {
    const calls = stubFetch([200, { ok: true }]);
    await league.login('ABCD-1234');
    expect(calls[0]!.url).toBe('/api/league/login');
    expect(calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ code: 'ABCD-1234' });

    stubFetch([401, { ok: false, error: '参加コードが違います' }]);
    const err = await league.login('x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LeagueError);
    expect(err).toMatchObject({ status: 401, message: '参加コードが違います' });
  });

  it('submit: JavaScript として送る (ブロックのプログラム)', async () => {
    const calls = stubFetch([201, { ok: true, entry: { id: 'u00001.1', name: 'たろう', rating: 1500, games: 0, createdAt: 1 } }]);
    const r = await league.submit('get_ready();');
    expect(r.entry.id).toBe('u00001.1');
    expect(calls[0]!.url).toBe('/api/league/submissions');
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ language: 'javascript', source: 'get_ready();' });
  });

  it('submit: Python は、そのまま Python として送る', async () => {
    const calls = stubFetch([201, { ok: true, entry: { id: 'u00001.2', name: 'たろう', rating: 1500, games: 0, createdAt: 2 } }]);
    await league.submit('print(1)', 'python');
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ language: 'python', source: 'print(1)' });
  });

  it('制限 (429) や検査の失敗の文言は、そのまま見せられる', async () => {
    stubFetch([429, { ok: false, error: '続けてエントリーするときは、20 秒待ってください' }]);
    await expect(league.submit('x')).rejects.toMatchObject({ status: 429, message: '続けてエントリーするときは、20 秒待ってください' });
  });

  it('info: ログインなしで、一般参加を受け付けているかを聞く', async () => {
    const calls = stubFetch([200, { ok: true, joinOpen: true }]);
    expect(await league.info()).toMatchObject({ joinOpen: true });
    expect(calls[0]).toMatchObject({ url: '/api/league/info', init: { method: 'GET' } });
  });

  it('サーバーにつながらないときは、状態 0 で、わかる言葉', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    await expect(league.me()).rejects.toMatchObject({ status: 0, message: 'サーバーにつながりませんでした' });
  });

  it('本文が JSON でない失敗でも、決まった文言にする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })),
    );
    await expect(league.me()).rejects.toMatchObject({ status: 502, message: 'リーグにエントリーできませんでした' });
  });
});

describe('出せるか', () => {
  it('出せる: JavaScript を受け付けていて、コードがある', () => {
    expect(checkReady(me(), 'get_ready();')).toEqual({ ok: true });
  });

  it('ブロックがなければ、出せない (空白だけも)', () => {
    expect(checkReady(me(), '')).toMatchObject({ ok: false });
    expect(checkReady(me(), ' \n ')).toMatchObject({ ok: false });
  });

  it('JavaScript を受け付けていなければ、出せない', () => {
    expect(checkReady(me({ languages: ['python'] }), 'x')).toMatchObject({ ok: false });
  });

  it('Python: 受け付けていれば出せる。受け付けていなければ、Python のことだとわかる文で断る', () => {
    expect(checkReady(me({ languages: ['javascript', 'python'] }), 'print(1)', 'python')).toEqual({ ok: true });
    expect(checkReady(me(), 'print(1)', 'python')).toEqual({ ok: false, reason: 'いまのリーグは、Python のプログラムを受け付けていません。' });
    expect(checkReady(me({ languages: ['python'] }), ' ', 'python')).toEqual({ ok: false, reason: 'プログラムがありません。ひな形から作ってみよう。' });
  });

  it('受け付ける言語がわからない (古いサーバー) ときは、受け付けているとみなす', () => {
    expect(acceptsLanguage(undefined, 'python')).toBe(true);
    expect(acceptsLanguage(['javascript'], 'python')).toBe(false);
  });

  it('いちばん新しい提出', () => {
    const e = (id: string, createdAt: number) => ({ id, name: 'n', rating: 1500, games: 0, createdAt });
    expect(latestEntry(me())).toBeNull();
    expect(latestEntry(me({ entries: [e('a', 1), e('c', 3), e('b', 2)] }))?.id).toBe('c');
    // 代表の候補は、いまの代表ではない
    expect(latestEntry(me({ entries: [e('a', 1), { ...e('c', 3), candidate: true }] }))?.id).toBe('a');
  });

  it('候補にできるか: 持てる数があり、代表がいて、まだいっぱいでないとき', () => {
    const rep = { id: 'r', name: 'n', rating: 1500, games: 0, createdAt: 1, status: 'active' as const };
    const cand = (id: string, status: 'active' | 'retired' = 'active') => ({ id, name: 'n', rating: 1500, games: 0, createdAt: 2, status, candidate: true });
    expect(candidateRoom(me({ entries: [rep] }))).toBe(false); // 古いサーバー (数がわからない)
    expect(candidateRoom(me({ entries: [], candidateLimit: 2 }))).toBe(false); // 代表がいない
    expect(candidateRoom(me({ entries: [rep, cand('c1')], candidateLimit: 2 }))).toBe(true);
    expect(candidateRoom(me({ entries: [rep, cand('c1'), cand('c2')], candidateLimit: 2 }))).toBe(false);
    expect(candidateRoom(me({ entries: [rep, cand('c1'), cand('c2', 'retired')], candidateLimit: 2 }))).toBe(true);
  });

  it('submit: 候補として送る', async () => {
    const calls = stubFetch([201, { ok: true, entry: { id: 'u00001.3', name: 'たろう', rating: 1500, games: 0, createdAt: 3, candidate: true } }]);
    await league.submit('get_ready();', 'javascript', true);
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ language: 'javascript', source: 'get_ready();', candidate: true });
  });
});
