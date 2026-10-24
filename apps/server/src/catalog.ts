// ルーム定義(マップ・CPU・制限時間)の一覧。永続ルーム(data/game_server_data)と一時ルーム(アップロード・合言葉コピー)を持つ。
// 旧版 tool/server_data_load.js の移植。ゲーム中の状態は持たない (それは GameRoom)。

import fs from 'node:fs';
import path from 'node:path';
import {
  parseMapFile,
  type MapFile,
  type Pos,
  type Side,
  type TerrainCode,
  type ValidatedRoom,
} from '@blockly-chaser/engine';
import { config } from './config.js';

export interface CpuConfig {
  turn: Side;
  level: number | string;
}

export interface RoomDef {
  id: string;
  name: string;
  width: number;
  height: number;
  turns: number;
  /** 固定マップ。null なら対戦ごとにランダム生成する */
  cells: TerrainCode[][] | null;
  cool: Pos | null;
  hot: Pos | null;
  autoBlock: number;
  autoPoint: number;
  autoSymmetry: boolean;
  cpu?: CpuConfig;
  /** 手番の制限時間 (秒)。未指定は config.defaultTurnTimeoutSec */
  timeoutSec?: number;
  /** 一時ルームの有効期限 (epoch ms)。永続ルームは undefined */
  deleteAt?: number;
}

export type JoinEntry = [label: string, roomId: string];

interface RawRoomFile {
  name?: string;
  room_id?: string;
  map_size_x?: number;
  map_size_y?: number;
  map_data?: unknown[];
  auto_block?: number;
  auto_point?: number;
  auto_symmetry?: boolean;
  cpu?: { turn?: Side; level?: number | string };
  turn?: number;
  timeout?: number;
  map?: MapFile;
}

/** 旧形式のルーム定義 (JSON) を RoomDef にする。map があれば固定マップ、無ければ自動生成 */
export function roomDefFromRaw(raw: RawRoomFile, id: string): RoomDef {
  const cpu = raw.cpu ? { turn: raw.cpu.turn ?? 'hot', level: raw.cpu.level ?? 3 } : undefined;
  const base = {
    id,
    name: raw.name ?? id,
    autoBlock: raw.auto_block ?? 20,
    autoPoint: raw.auto_point ?? 30,
    autoSymmetry: raw.auto_symmetry === true,
    ...(cpu ? { cpu } : {}),
    ...(raw.timeout ? { timeoutSec: raw.timeout } : {}),
  };
  if (raw.map) {
    const m = parseMapFile(raw.map);
    return { ...base, width: m.width, height: m.height, turns: m.turnMax, cells: m.cells, cool: m.cool, hot: m.hot };
  }
  return {
    ...base,
    width: raw.map_size_x ?? 15,
    height: raw.map_size_y ?? 17,
    turns: raw.turn ?? 100,
    cells: null,
    cool: null,
    hot: null,
  };
}

const isUploadRoom = (id: string): boolean => id.startsWith('upload_') && !id.includes('?');

export class Catalog {
  private defs = new Map<string, RoomDef>();
  private joinList: JoinEntry[] = [];

  /** data/game_server_data/*.json を読み込む。cpu ありの auto_* ルームには、cpu なしの vs_* ルームも自動で作る */
  loadPermanent(dir = path.join(config.dataDir, 'game_server_data')): void {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as RawRoomFile;
      if (!raw.room_id) throw new Error(`room_id がありません: ${file}`);
      if (raw.map_data && raw.map_data.length > 0) {
        console.warn(`[catalog] ${file}: 数値の map_data は未対応のためランダム生成として扱います`);
      }
      const def = roomDefFromRaw(raw, raw.room_id);
      this.defs.set(def.id, def);
      this.joinList.push([(def.cpu ? 'AUTO: ' : 'VS: ') + def.name, def.id]);
      if (def.cpu) {
        const { cpu: _cpu, ...rest } = def;
        const vs: RoomDef = { ...rest, id: def.id.replace(/^auto_/, 'vs_') };
        this.defs.set(vs.id, vs);
        this.joinList.push(['VS: ' + vs.name, vs.id]);
      }
    }
  }

  /** 定義をそのまま登録する (テストや内部用)。上限や有効期限の扱いはしない */
  add(def: RoomDef): void {
    this.defs.set(def.id, def);
    this.joinList.push([def.name, def.id]);
  }

  get(id: string): RoomDef | undefined {
    return this.defs.get(id);
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  /** 合言葉つきルーム ("<ルームID>?<合言葉>") は、元のルームを複製して作る */
  copyForToken(id: string): RoomDef | undefined {
    if (!id.includes('?')) return undefined;
    const base = this.defs.get(id.split('?')[0]!);
    if (!base) return undefined;
    const copy: RoomDef = {
      ...base,
      id,
      name: 'room_onetime_' + base.name,
      deleteAt: Date.now() + config.deleteRoomMinutes * 60_000,
    };
    this.defs.set(id, copy);
    this.joinList.push([copy.name, id]);
    return copy;
  }

  /** アップロード等で作る一時ルーム。上限超過なら undefined */
  addTemporary(validated: ValidatedRoom, id: string, cpu?: CpuConfig): RoomDef | undefined {
    if (isUploadRoom(id)) {
      const count = [...this.defs.keys()].filter(isUploadRoom).length;
      if (count >= config.maxUploadRooms) return undefined;
    }
    const raw: RawRoomFile = {
      name: validated.name,
      auto_block: validated.auto_block,
      auto_point: validated.auto_point,
      auto_symmetry: validated.auto_symmetry,
      ...(validated.map ? { map: validated.map } : { map_size_x: validated.map_size_x, map_size_y: validated.map_size_y, turn: validated.turn }),
      ...(cpu ? { cpu } : {}),
    };
    const def: RoomDef = { ...roomDefFromRaw(raw, id), deleteAt: Date.now() + config.deleteRoomMinutes * 60_000 };
    this.defs.set(id, def);
    this.joinList.push([def.name, id]);
    return def;
  }

  /** 一時ルームだけ削除できる。永続ルームは消さない */
  remove(id: string): boolean {
    const def = this.defs.get(id);
    if (!def || def.deleteAt === undefined) return false;
    this.defs.delete(id);
    this.joinList = this.joinList.filter(([, rid]) => rid !== id);
    return true;
  }

  /** 公開してよい一覧。合言葉つきルーム ("?" を含む) は第三者に読み取られないよう除外する */
  listPublic(): RoomDef[] {
    return [...this.defs.values()].filter((d) => !d.id.includes('?'));
  }

  /** 参加メニュー用。一時コピー (room_onetime) と合言葉つきルームは出さない */
  listJoinEntries(): JoinEntry[] {
    return this.joinList.filter(([label, id]) => !label.includes('room_onetime') && !id.includes('?'));
  }

  expiredTemporaryIds(now = Date.now()): string[] {
    return [...this.defs.values()].filter((d) => d.deleteAt !== undefined && d.deleteAt < now).map((d) => d.id);
  }
}
