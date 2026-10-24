// アップロードされたルーム定義の共通バリデーション (旧版 tool/validate_room.js の移植)。
// HTTP と Socket.io のどちらの経路からでも必ずこの関数を通し、検証内容が経路ごとにずれないようにする。
//
// 数値項目は範囲を見る前に Number.isInteger() で型を確定させる。
// 文字列や配列などをそのまま比較演算子に渡すと NaN 比較となり、
// 大小比較がすべて false になって範囲チェックをすり抜けるため。

import { DEFAULT_LEGEND, parseMapFile, serializeMapFile, type MapFile } from './mapfile.js';

export const MAP_SIZE_MIN = 5;
export const MAP_SIZE_MAX = 30;
export const TURN_MIN = 1;
export const TURN_MAX = 500;
export const NAME_MAX_LENGTH = 32;

/** legend の値として許可するマス種別 (プレイヤー位置は cool/hot で別管理するので床/ブロック/アイテムのみ) */
const CELL_TYPE_ALLOWED = new Set(['floor', 'block', 'item']);

export interface ValidatedRoom {
  name: string;
  auto_block: number;
  auto_point: number;
  auto_symmetry: boolean;
  /** 具体的なマップ。無ければ map_size_x/map_size_y/turn でサーバーが自動生成する */
  map?: MapFile;
  map_size_x?: number;
  map_size_y?: number;
  turn?: number;
  map_data?: never[];
}

export type ValidateResult = { ok: true; value: ValidatedRoom } | { ok: false; errors: string[] };

/** 制御文字 (改行・タブ含む) を除去する。ログ汚染と表示崩れの防止 */
const sanitizeName = (value: string): string => value.replace(/[\x00-\x1F\x7F]/g, '').trim();

const isIntInRange = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateRoom(input: unknown): ValidateResult {
  const errors: string[] = [];

  // オブジェクト以外は以降の参照が成立しないため即座に打ち切る
  if (!isPlainObject(input)) return { ok: false, errors: ['ルームデータの形式が正しくありません'] };

  let name = '';
  if (typeof input.name !== 'string') {
    errors.push('name は文字列で指定してください');
  } else {
    name = sanitizeName(input.name);
    if (name.length < 1) errors.push('name が必要です');
    else if (name.length > NAME_MAX_LENGTH) errors.push('name は ' + NAME_MAX_LENGTH + ' 文字以内');
  }

  if (input.auto_symmetry !== undefined && typeof input.auto_symmetry !== 'boolean') {
    errors.push('auto_symmetry は true / false で指定してください');
  }

  // map (行文字列グリッドJSON) が指定されていれば具体的なグリッドを持つマップ、
  // 指定がなければ map_size_x/map_size_y/turn + auto_block/auto_point によるサーバー側自動生成。
  const hasMap = isPlainObject(input.map);

  let sizeX: unknown;
  let sizeY: unknown;
  let turnMax: unknown;
  let mapOut: MapFile | null = null;

  if (hasMap) {
    const map = input.map as Record<string, unknown>;
    sizeX = map.width;
    sizeY = map.height;
    turnMax = map.turnMax;

    if (!isIntInRange(sizeX, MAP_SIZE_MIN, MAP_SIZE_MAX)) errors.push(`map の width は ${MAP_SIZE_MIN}〜${MAP_SIZE_MAX} の整数`);
    if (!isIntInRange(sizeY, MAP_SIZE_MIN, MAP_SIZE_MAX)) errors.push(`map の height は ${MAP_SIZE_MIN}〜${MAP_SIZE_MAX} の整数`);
    if (!isIntInRange(turnMax, TURN_MIN, TURN_MAX)) errors.push(`map の turnMax は ${TURN_MIN}〜${TURN_MAX} の整数`);

    // legend: 省略可 (省略時は既定の . # *)。指定する場合は1文字キー -> floor/block/item のみ
    const legend = map.legend === undefined ? DEFAULT_LEGEND : map.legend;
    let legendValid = isPlainObject(legend);
    if (legendValid) {
      for (const sym of Object.keys(legend as object)) {
        if (sym.length !== 1 || !CELL_TYPE_ALLOWED.has((legend as Record<string, string>)[sym]!)) {
          legendValid = false;
          break;
        }
      }
    }
    if (!legendValid) errors.push('map の legend は「1文字 -> floor/block/item」の形式で指定してください');

    // rows: legend が正しい場合のみ意味のある検証ができる
    if (legendValid && !errors.length) {
      const lg = legend as Record<string, string>;
      const rows = map.rows;
      if (!Array.isArray(rows) || rows.length !== sizeY) {
        errors.push('map の rows の行数が height と一致しません');
      } else {
        rowCheck: for (const rowStr of rows) {
          if (typeof rowStr !== 'string' || rowStr.length !== sizeX) {
            errors.push('map の rows の行の文字数が width と一致しません');
            break;
          }
          for (const ch of rowStr) {
            if (!(ch in lg)) {
              errors.push('map の rows に legend で定義されていない文字が含まれています');
              break rowCheck;
            }
          }
        }
      }
    }

    if (!errors.length) {
      const parsed = parseMapFile(map as unknown as MapFile);
      const w = sizeX as number;
      const h = sizeY as number;
      const inBounds = (p: { x: number; y: number } | null): boolean =>
        !!p && isIntInRange(p.x, 0, w - 1) && isIntInRange(p.y, 0, h - 1);
      // 範囲外のまま床判定に進むと rows への添字アクセスで落ちるので、範囲内の場合だけ床判定する
      const lg = legend as Record<string, string>;
      const rows = map.rows as string[];
      const onFloor = (p: { x: number; y: number } | null): boolean =>
        inBounds(p) && lg[rows[p!.y]![p!.x]!] === 'floor';

      if (map.cool !== undefined) {
        if (!inBounds(parsed.cool)) errors.push('map の cool が盤面の範囲外です');
        else if (!onFloor(parsed.cool)) errors.push('map の cool が床以外のマス(壁・アイテム)の上にあります');
      }
      if (map.hot !== undefined) {
        if (!inBounds(parsed.hot)) errors.push('map の hot が盤面の範囲外です');
        else if (!onFloor(parsed.hot)) errors.push('map の hot が床以外のマス(壁・アイテム)の上にあります');
      }
      if (parsed.cool && parsed.hot && parsed.cool.x === parsed.hot.x && parsed.cool.y === parsed.hot.y) {
        errors.push('map の cool と hot が同じマスになっています');
      }
      if (!errors.length) mapOut = serializeMapFile({ ...parsed, name });
    }
  } else {
    if (!isIntInRange(input.map_size_x, MAP_SIZE_MIN, MAP_SIZE_MAX)) errors.push(`map_size_x は ${MAP_SIZE_MIN}〜${MAP_SIZE_MAX} の整数`);
    if (!isIntInRange(input.map_size_y, MAP_SIZE_MIN, MAP_SIZE_MAX)) errors.push(`map_size_y は ${MAP_SIZE_MIN}〜${MAP_SIZE_MAX} の整数`);
    if (!isIntInRange(input.turn, TURN_MIN, TURN_MAX)) errors.push(`turn は ${TURN_MIN}〜${TURN_MAX} の整数`);
    sizeX = input.map_size_x;
    sizeY = input.map_size_y;
    turnMax = input.turn;
  }

  // 寸法が確定していない場合、これ以降の検証は意味を成さないため打ち切る
  if (errors.length) return { ok: false, errors };

  const cellCount = (sizeX as number) * (sizeY as number);
  const autoBlock = input.auto_block ?? 20;
  const autoPoint = input.auto_point ?? 30;
  // map を渡さなかった場合のみサーバー側で自動生成が走るので、そのときだけマス数を上限とする
  const autoMax = hasMap ? Number.MAX_SAFE_INTEGER : cellCount;

  if (!isIntInRange(autoBlock, 0, autoMax)) errors.push('auto_block は 0〜' + autoMax + ' の整数');
  if (!isIntInRange(autoPoint, 0, autoMax)) errors.push('auto_point は 0〜' + autoMax + ' の整数');
  if (errors.length) return { ok: false, errors };

  // 検証を通った項目だけを組み直して返す。入力をそのまま使うと
  // 未知のキー (内部状態を上書きしうるもの) が混入するため、明示的に列挙する
  const value: ValidatedRoom = {
    name,
    auto_block: autoBlock as number,
    auto_point: autoPoint as number,
    auto_symmetry: input.auto_symmetry === true,
  };
  if (hasMap) {
    value.map = mapOut!;
  } else {
    value.map_size_x = sizeX as number;
    value.map_size_y = sizeY as number;
    value.map_data = [];
    value.turn = turnMax as number;
  }
  return { ok: true, value };
}
