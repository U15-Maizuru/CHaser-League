// 基準 Bot (組み込みの AI) を、リーグの対戦に入れる統合テスト

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ANCHORS, anchorEntryId, anchorSource } from '@league/anchors';
import { runOnce } from '@league/runner';
import { startService, type RunningService } from './app.js';
import { loadConfig, type ServiceConfig } from './config.js';
import { ADMIN, Client, SECRET, claimRaw, fixture, makeConfig, now, runnerOpts } from './test-harness.js';

describe('基準 Bot (組み込みの AI)', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const wallhug = ANCHORS.find((a) => a.id === 'wallhug')!;
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig({ anchors: [wallhug], anchorsEnabled: true, ...over });
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<void> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    expect((await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
  }

  it('起動すると、定義のレーティングで登録される。参加者が 1 人でも、基準 Bot と対戦する (プログラムは同梱の Python)', async () => {
    await start();
    const id = anchorEntryId('wallhug');
    expect(s!.service.league.entry(id)).toMatchObject({ name: wallhug.name, rating: wallhug.rating, fixed: true, status: 'active' });
    await submitAs(101);
    const r = await claimRaw(s!);
    const job = r.json!.job!;
    expect(job).not.toBeNull();
    const ai = job.a.entryId === id ? job.a : job.b;
    expect(ai).toEqual({ entryId: id, language: 'python', source: anchorSource('wallhug'), name: wallhug.name });
    // 参加者の一覧には出ない
    expect((await new Client(url(), ADMIN).req('GET', '/api/admin/participants')).json.participants.map((p: { userId: string }) => p.userId)).not.toContain(`anchor:${id}`);
  });

  it('実行プログラムで、基準 Bot と参加者の試合を最後まで通せる。レーティングは、参加者と同じように動く', async () => {
    await start();
    await submitAs(101);
    expect((await runOnce(runnerOpts(s!))).ran).not.toBeNull();
    const ai = s!.service.league.entry(anchorEntryId('wallhug'))!;
    expect(ai.games).toBe(2);
    expect(ai.rating).not.toBe(wallhug.rating);
  }, 60_000);

  it('再起動しても、試合で動いたレーティングを、定義の値に戻さない。使わない設定にすると、退役する (成績は残る)', async () => {
    const config = await start();
    const id = anchorEntryId('wallhug');
    (s!.service.league.entry(id) as { rating: number }).rating = 1234;
    s!.service.save();
    await s!.close();
    s = await startService(config, { now });
    expect(s!.service.league.entry(id)?.rating).toBe(1234);
    await s!.close();
    s = await startService({ ...config, anchorsEnabled: false }, { now });
    expect(s!.service.league.entry(id)).toMatchObject({ status: 'retired', rating: 1234 });
  });

  it('ランキングには、別枠 (anchors) で、段階・戦い方・説明つきで並ぶ。公開ランキングでも名前はそのまま。参加者がいなくても出る', async () => {
    await start();
    const admin = new Client(url(), ADMIN);
    await admin.req('POST', '/api/admin/settings', { publicRankingHours: 1 });
    const r = (await new Client(url()).req('GET', '/api/league/ranking')).json;
    expect(r.ranked).toEqual([]);
    expect(r.anchors).toEqual([expect.objectContaining({ id: anchorEntryId('wallhug'), name: wallhug.name, rank: 0, level: 1, style: wallhug.style, summary: wallhug.summary })]);
    expect(JSON.stringify(r)).not.toContain('userId');
    expect((await admin.req('GET', '/api/admin/ranking')).json.anchors).toHaveLength(1);
  });

  it('管理アプリで、使う・使わないを切り替えられる (環境変数より優先し、再起動しても残る)。定義と成績を見られる', async () => {
    const config = await start();
    const admin = new Client(url(), ADMIN);
    const st = (await admin.req('GET', '/api/admin/settings')).json.anchors;
    expect(st).toMatchObject({ enabled: true, defaultEnabled: true });
    expect(st.list).toEqual([
      { id: anchorEntryId('wallhug'), key: 'wallhug', builtIn: true, language: 'python', name: wallhug.name, level: 1, style: wallhug.style, summary: wallhug.summary, rating: wallhug.rating, initialRating: wallhug.rating, games: 0, wins: 0, draws: 0, losses: 0 },
    ]);
    const off = await admin.req('POST', '/api/admin/settings', { anchorsEnabled: false });
    expect(off.json.anchors.enabled).toBe(false);
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('retired');
    await s!.close();
    s = await startService(config, { now });
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('retired'); // 環境変数 (使う) より、管理アプリの値
    await new Client(url(), ADMIN).req('POST', '/api/admin/settings', { anchorsEnabled: true });
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('active');
    expect((await new Client(url(), ADMIN).req('POST', '/api/admin/settings', { anchorsEnabled: 'no' })).status).toBe(400);
  });

  it('設定: 既定は同梱の 3 体を使う。LEAGUE_ANCHORS=off で使わない', () => {
    const base = { LEAGUE_INVITE_SECRET: SECRET };
    expect(loadConfig(base)).toMatchObject({ anchorsEnabled: true });
    expect(loadConfig(base).anchors.map((a) => a.id)).toEqual(['wallhug', 'looker', 'trap_escape']);
    expect(loadConfig({ ...base, LEAGUE_ANCHORS: 'off' }).anchorsEnabled).toBe(false);
  });

  describe('管理アプリから登録する AI (ソースはサーバーにだけ置く)', () => {
    /** 登録する AI。プログラムは、同梱の AI のソースを借りる (中身は何でもよい) */
    const input = (over: Record<string, unknown> = {}) => ({
      key: 'sample',
      name: 'サンプル',
      style: '見本',
      summary: 'テスト用の AI です。',
      rating: 1600,
      language: 'python',
      source: `# sample\n${anchorSource('wallhug')}`,
      ...over,
    });
    const sampleId = anchorEntryId('sample');

    it('登録すると、最初のレーティングで対戦に入り、試合ではそのソースを実行プログラムに渡す。管理 API の一覧にも、ランキングにも、ソースは出ない', async () => {
      await start({ anchors: [] });
      const admin = new Client(url(), ADMIN);
      const r = await admin.req('POST', '/api/admin/anchors', input());
      expect(r.status).toBe(201);
      expect(r.json.anchors.list).toEqual([
        { id: sampleId, key: 'sample', builtIn: false, language: 'python', name: 'サンプル', level: 1, style: '見本', summary: 'テスト用の AI です。', rating: 1600, initialRating: 1600, games: 0, wins: 0, draws: 0, losses: 0 },
      ]);
      expect(JSON.stringify(r.json)).not.toContain('# sample');
      expect(s!.service.league.entry(sampleId)).toMatchObject({ name: 'サンプル', rating: 1600, fixed: true, status: 'active' });

      await submitAs(101);
      const job = (await claimRaw(s!)).json!.job!;
      const ai = job.a.entryId === sampleId ? job.a : job.b;
      expect(ai).toEqual({ entryId: sampleId, language: 'python', source: input().source, name: 'サンプル' });

      await admin.req('POST', '/api/admin/settings', { publicRankingHours: 1 });
      const ranking = (await new Client(url()).req('GET', '/api/league/ranking')).json;
      expect(ranking.anchors).toEqual([expect.objectContaining({ id: sampleId, name: 'サンプル', level: 1 })]);
      expect(JSON.stringify(ranking)).not.toContain('# sample');
      expect(JSON.stringify((await admin.req('GET', '/api/admin/settings')).json)).not.toContain('# sample');
    });

    it('定義ファイルの中身を、登録と同じ形 (ソースつき) で返す。そのまま登録し直せる。同梱の AI も返す。合言葉がなければ使えない', async () => {
      await start({ anchors: [wallhug] });
      const admin = new Client(url(), ADMIN);
      await admin.req('POST', '/api/admin/anchors', input());
      await admin.req('POST', `/api/admin/anchors/sample`, { ...input({ name: 'サンプル2', rating: 1700 }), source: undefined });
      const r = await admin.req('GET', '/api/admin/anchors/sample/definition');
      expect(r.status).toBe(200);
      // 差し替えたあとの定義 (最初のレーティングも、差し替えた値。いまのレーティングではない)
      expect(r.json.definition).toEqual(input({ name: 'サンプル2', rating: 1700 }));

      // 消してから、書き出した定義で登録し直せる
      await admin.req('POST', '/api/admin/anchors/sample/delete', {});
      expect((await admin.req('POST', '/api/admin/anchors', r.json.definition)).status).toBe(201);

      expect((await admin.req('GET', '/api/admin/anchors/wallhug/definition')).json.definition).toEqual({
        key: 'wallhug', name: wallhug.name, style: wallhug.style, summary: wallhug.summary, rating: wallhug.rating, language: 'python', source: anchorSource('wallhug'),
      });
      expect((await admin.req('GET', '/api/admin/anchors/nothing/definition')).status).toBe(404);
      expect((await new Client(url()).req('GET', '/api/admin/anchors/sample/definition')).status).toBe(401);
    });

    it('再起動しても残る (サーバーのデータの anchors/ に置く)。バックアップにも入る', async () => {
      const config = await start({ anchors: [] });
      const admin = new Client(url(), ADMIN);
      expect((await admin.req('POST', '/api/admin/anchors', input())).status).toBe(201);
      await s!.close();
      s = await startService(config, { now });
      expect(s!.service.anchors.state().list.map((a) => a.key)).toEqual(['sample']);
      expect(s!.service.league.entry(sampleId)?.status).toBe('active');
      const backup = (await new Client(url(), ADMIN).req('GET', '/api/admin/backup')).json.backup;
      expect(backup.files['anchors/sample.json']).toMatchObject({ id: 'sample', source: input().source });
    });

    it('同梱の AI と一緒に、段階の順に並ぶ。差し替えは、ソースを省くといまのまま。プログラムの中身が変わったときだけ、測り直す', async () => {
      await start();
      const admin = new Client(url(), ADMIN);
      await admin.req('POST', '/api/admin/anchors', input());
      expect(s!.service.anchors.state().list.map((a) => [a.key, a.builtIn])).toEqual([
        ['wallhug', true],
        ['sample', false],
      ]);
      Object.assign(s!.service.league.entry(sampleId)!, { rating: 1750, rd: 45, games: 60, wins: 30, losses: 30 });
      const r = await admin.req('POST', '/api/admin/anchors/sample', { ...input({ name: 'サンプル改', rating: 1650 }), key: undefined, source: undefined });
      expect(r.status).toBe(200);
      expect(r.json.anchors.list[1]).toMatchObject({ name: 'サンプル改', rating: 1750, initialRating: 1650 });
      expect(s!.service.league.entry(sampleId)).toMatchObject({ name: 'サンプル改', rating: 1750, rd: 45, games: 60 });
      // 同じ中身を送っても (改行の違いだけでも)、測り直さない
      await admin.req('POST', '/api/admin/anchors/sample', { ...input({ name: 'サンプル改', source: input().source.replace(/\r?\n/g, '\r\n') }), key: undefined });
      expect(s!.service.league.entry(sampleId)).toMatchObject({ rd: 45, games: 60 });
      await admin.req('POST', '/api/admin/anchors/sample', { ...input({ name: 'サンプル改' }), key: undefined });
      await submitAs(101);
      // ソースは、いまのまま
      const job = (await claimRaw(s!)).json!.job!;
      const ai = [job.a, job.b].find((b) => b.entryId === sampleId);
      if (ai) expect(ai.source).toBe(input().source);
      // ソースを渡すと、差し替わる
      expect((await admin.req('POST', '/api/admin/anchors/sample', { ...input({ name: 'サンプル改', source: '# v2\n' + anchorSource('wallhug') }), key: undefined })).status).toBe(200);
      // 中身が変わったので、レーティングは引き継いで、測り直す
      expect(s!.service.anchors.state().list[1]).toMatchObject({ name: 'サンプル改', rating: 1750, games: 0, wins: 0, losses: 0 });
      expect(s!.service.league.entry(sampleId)).toMatchObject({ rating: 1750, rd: 120, games: 0 });
    });

    it('消すと、対戦から外れて成績が残る。同じ ID で登録し直すと、前のレーティングから続ける (定義から消えた AI を登録するときも同じ)', async () => {
      const config = await start({ anchors: [] });
      // 前は定義にあった AI (いまはない) の成績。起動すると退役になる
      s!.service.league.ensureAnchor({ id: anchorEntryId('old_ai'), name: 'オールド', rating: 1570, now: now() });
      (s!.service.league.entry(anchorEntryId('old_ai')) as { rating: number }).rating = 1588;
      s!.service.save();
      await s!.close();
      s = await startService(config, { now });
      expect(s!.service.league.entry(anchorEntryId('old_ai'))).toMatchObject({ status: 'retired', rating: 1588 });
      const admin = new Client(url(), ADMIN);
      expect((await admin.req('POST', '/api/admin/anchors', input({ key: 'old_ai', name: 'オールド', rating: 1570 }))).status).toBe(201);
      expect(s!.service.league.entry(anchorEntryId('old_ai'))).toMatchObject({ status: 'active', rating: 1588 });

      const del = await admin.req('POST', '/api/admin/anchors/old_ai/delete', {});
      expect(del.status).toBe(200);
      expect(del.json.anchors.list).toEqual([]);
      expect(s!.service.league.entry(anchorEntryId('old_ai'))).toMatchObject({ status: 'retired', rating: 1588 });
      expect(fs.existsSync(path.join(config.dataDir, 'anchors', 'old_ai.json'))).toBe(false);
      expect((await admin.req('POST', '/api/admin/anchors/old_ai/delete', {})).status).toBe(404);

      // 違うプログラムで登録し直したときも、レーティングは引き継いで、測り直す。再起動では、測り直さない
      Object.assign(s!.service.league.entry(anchorEntryId('old_ai'))!, { rd: 45, games: 60 });
      await admin.req('POST', '/api/admin/anchors', input({ key: 'old_ai', name: 'オールド', source: '# v2\n' + anchorSource('wallhug') }));
      expect(s!.service.league.entry(anchorEntryId('old_ai'))).toMatchObject({ status: 'active', rating: 1588, rd: 120, games: 0 });
      Object.assign(s!.service.league.entry(anchorEntryId('old_ai'))!, { rd: 45, games: 60 });
      s!.service.save();
      await s!.close();
      s = await startService(config, { now });
      expect(s!.service.league.entry(anchorEntryId('old_ai'))).toMatchObject({ status: 'active', rd: 45, games: 60 });
    });

    it('段階 (Lv.) は、使っている AI の強さの低い順に、自動で付く。登録した AI が同梱より弱ければ前に入り、試合で順が入れ替われば付け直す', async () => {
      await start({ anchors: ANCHORS.filter((a) => ['wallhug', 'looker', 'trap_escape'].includes(a.id)) });
      const admin = new Client(url(), ADMIN);
      // スネア (1515) とスカウト (1445) のあいだに入る、弱めの AI
      expect((await admin.req('POST', '/api/admin/anchors', input({ key: 'mini', name: 'ミニ', rating: 1480 }))).status).toBe(201);
      const levels = async (): Promise<string[]> => {
        await admin.req('POST', '/api/admin/settings', { publicRankingHours: 1 });
        const ranking = (await new Client(url()).req('GET', '/api/league/ranking')).json.anchors as { id: string; level: number }[];
        const state = s!.service.anchors.state().list;
        // ランキングと管理アプリの段階は、同じ
        for (const row of ranking) expect(state.find((a) => a.id === row.id)?.level).toBe(row.level);
        return [...ranking].sort((a, b) => a.level - b.level).map((row) => row.id.replace('anchor.', ''));
      };
      expect(await levels()).toEqual(['wallhug', 'looker', 'mini', 'trap_escape']);
      // 試合でレーティングが動いて、順が入れ替わると、段階も入れ替わる
      (s!.service.league.entry(anchorEntryId('mini')) as { rating: number }).rating = 1300;
      expect(await levels()).toEqual(['wallhug', 'mini', 'looker', 'trap_escape']);
      expect(s!.service.anchors.state().list.map((a) => a.level)).toEqual([1, 2, 3, 4]);
    });

    it('組み込みの AI を使わない設定のときは、登録しても対戦に入らない', async () => {
      await start({ anchors: [], anchorsEnabled: false });
      const admin = new Client(url(), ADMIN);
      expect((await admin.req('POST', '/api/admin/anchors', input())).status).toBe(201);
      expect(s!.service.league.entry(sampleId)).toBeUndefined();
      await admin.req('POST', '/api/admin/settings', { anchorsEnabled: true });
      expect(s!.service.league.entry(sampleId)?.status).toBe('active');
    });

    it('正しくない登録は断る (何も保存しない)。同梱の AI は、差し替えも削除もできない', async () => {
      const config = await start();
      const admin = new Client(url(), ADMIN);
      const bad: [Record<string, unknown>, string][] = [
        [{ key: 'Strong' }, 'ID'],
        [{ key: 'a'.repeat(33) }, 'ID'],
        [{ key: 'wallhug' }, '同梱'],
        [{ name: '' }, '名前'],
        [{ name: wallhug.name }, 'ほかの組み込みの AI'],
        [{ rating: 1500.5 }, 'レーティング'],
        [{ rating: 99 }, 'レーティング'],
        [{ summary: 'あ'.repeat(201) }, '説明'],
        [{ language: 'ruby' }, '言語'],
        [{ source: '' }, 'プログラム'],
        [{ source: 'x'.repeat(100_001) }, 'プログラム'],
      ];
      for (const [over, word] of bad) {
        const r = await admin.req('POST', '/api/admin/anchors', input(over));
        expect(r.status, JSON.stringify(over).slice(0, 60)).toBe(400);
        expect(r.json.error).toContain(word);
      }
      expect(fs.readdirSync(path.join(config.dataDir, 'anchors'))).toEqual([]);
      expect((await admin.req('POST', '/api/admin/anchors', input())).status).toBe(201);
      expect((await admin.req('POST', '/api/admin/anchors', input())).status).toBe(400); // 登録済み
      expect((await admin.req('POST', '/api/admin/anchors/wallhug', input())).status).toBe(400);
      expect((await admin.req('POST', '/api/admin/anchors/wallhug/delete', {})).status).toBe(400);
      expect((await admin.req('POST', '/api/admin/anchors/nothing', input())).status).toBe(404);
      // 管理の合言葉がないと、使えない
      expect((await new Client(url()).req('POST', '/api/admin/anchors', input({ key: 'other', name: 'ほか' }))).status).toBe(401);
    });
  });
});
