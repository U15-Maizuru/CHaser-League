import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 3000),
  /**
   * アップロードされたルームデータの認証キー。公開サーバーでは環境変数 COMMON_KEY で必ず上書きすること
   * (ソースコードは公開リポジトリにあるため、既定値は秘密として扱えない)。
   * 既定値はローカル開発とデスクトップ版のためのフォールバック
   */
  commonKey: process.env.COMMON_KEY ?? 'U15_Procon',
  commonKeyIsDefault: !process.env.COMMON_KEY,
  /** アップロード/一時ルームの保持時間 (分) */
  deleteRoomMinutes: Number(process.env.DELETE_ROOM_MINUTES ?? 60),
  /** 手番の制限時間の既定値 (秒) */
  defaultTurnTimeoutSec: 10,
  /** アップロードで作れるルーム数の上限。アップロードは無認証なので、上限がないとメモリを際限なく使われる */
  maxUploadRooms: 100,
  /** ゲームデータの場所 (data/) */
  dataDir: process.env.DATA_DIR ?? path.resolve(here, '../../../data'),
  /** ビルド済みのフロントエンド */
  webDist: process.env.WEB_DIST ?? path.resolve(here, '../../web/dist'),
};
