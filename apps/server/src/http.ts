import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { validateRoom } from '@blockly-chaser/engine';
import { config } from './config.js';
import type { GameServer } from './gameServer.js';
import type { RoomDef } from './catalog.js';
import { WORKER_SCRIPT_PATH, workerCspHeaderForRequest } from './workerCsp.js';

/** 一覧に出す要約。マップの中身(盤面)や内部状態は含めない */
function summarize(def: RoomDef, game: GameServer) {
  const room = game.rooms.get(def.id);
  return {
    id: def.id,
    name: def.name,
    width: def.width,
    height: def.height,
    turns: def.turns,
    randomMap: def.cells === null,
    cpu: def.cpu ? { turn: def.cpu.turn, level: def.cpu.level } : null,
    seats: {
      cool: { taken: room?.seats.cool.taken ?? false, name: room?.nameOf('cool') ?? '' },
      hot: { taken: room?.seats.hot.taken ?? false, name: room?.nameOf('hot') ?? '' },
    },
    inMatch: room?.match ?? false,
  };
}

/** ルームコード (6桁)。予測しにくい乱数を使い、既存ルームとの衝突も避ける */
function generateRoomCode(exists: (id: string) => boolean): string | null {
  for (let i = 0; i < 10; i++) {
    const code = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
    if (!exists('upload_' + code)) return code;
  }
  return null;
}

/**
 * 画面のビルド (dist) を配るときの設定。assets/ のファイルは、名前に中身の印が入っていて、中身が変われば名前も変わるので、
 * ブラウザに長く持たせる (開くたびに問い合わせない・更新のたびに、変わっていないものを送り直さない)。ほかのファイルは、いままでどおり毎回確かめる
 */
export function webAssetHeaders(dist: string): (res: { setHeader(name: string, value: string): unknown }, file: string) => void {
  const assets = path.resolve(dist, 'assets') + path.sep;
  return (res, file) => {
    if (path.resolve(file).startsWith(assets)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  };
}

export function createHttpApp(game: GameServer): Express {
  const app = express();
  // TLS を終端するリバースプロキシ配下では X-Forwarded-* を信頼しないと、
  // レート制限が全リクエストを同一クライアントと見なしてしまう
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  // Python 実行用 Worker の通信先を Pyodide の配置先だけに限定する (旧版 app.js と同じ)
  app.use(WORKER_SCRIPT_PATH, (req, res, next) => {
    res.setHeader('Content-Security-Policy', workerCspHeaderForRequest(req));
    next();
  });
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/rooms', (_req, res) => {
    res.json(game.catalog.listPublic().map((d) => summarize(d, game)));
  });

  app.get('/api/rooms/:id', (req, res) => {
    const id = req.params.id;
    const def = game.catalog.get(id);
    // 合言葉つきルームは存在を明かさない
    if (!def || id.includes('?')) return void res.status(404).json({ ok: false });
    // 固定マップなら、プレビュー用に盤面も返す (ランダム生成のマップは対戦ごとに変わるので null)
    res.json({ ...summarize(def, game), map: def.cells ? { cells: def.cells, cool: def.cool, hot: def.hot } : null });
  });

  app.get('/api/bgm', (_req, res) => {
    const dir = path.join(config.dataDir, 'bgm_data');
    res.json(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  });
  app.use('/bgm', express.static(path.join(config.dataDir, 'bgm_data')));

  // アップロードは無認証で誰でも実行できるため、投稿頻度を制限する
  const uploadLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, errors: ['アップロードの回数が多すぎます。しばらく待ってから再度お試しください'] },
  });

  app.post('/api/upload-map', uploadLimiter, (req, res) => {
    const result = validateRoom(req.body);
    if (!result.ok) return void res.status(400).json({ ok: false, errors: result.errors });

    const code = generateRoomCode((id) => game.catalog.has(id));
    if (!code) {
      return void res.status(503).json({ ok: false, errors: ['ルームを作成できませんでした。しばらく待ってから再度お試しください'] });
    }
    const roomId = 'upload_' + code;
    const def = game.catalog.addTemporary(result.value, roomId, { turn: 'hot', level: 3 });
    if (!def) {
      return void res.status(503).json({ ok: false, errors: ['ルームの上限に達しています。しばらく待ってから再度お試しください'] });
    }
    game.registerRoom(roomId);
    res.json({ ok: true, room_id: roomId, shortCode: code });
  });

  // ビルド済みのフロントエンド (あれば)。API 以外は SPA として index.html を返す
  if (fs.existsSync(path.join(config.webDist, 'index.html'))) {
    app.use(express.static(config.webDist, { setHeaders: webAssetHeaders(config.webDist) }));
    app.get(/^\/(?!api\/|socket\.io\/|bgm\/).*/, (_req, res) => {
      res.sendFile(path.join(config.webDist, 'index.html'));
    });
  }

  app.use((_req, res) => void res.status(404).json({ ok: false }));
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ ok: false });
  });
  return app;
}
